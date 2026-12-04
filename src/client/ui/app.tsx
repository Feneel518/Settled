import { useEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_SETTINGS, type Seat } from '../../engine/game.ts';
import type { Settings } from '../../engine/types.ts';
import { configureAudio, play, unlockAudio } from '../audio.ts';
import { IslandScene } from '../scene/scene.ts';
import { LocalSession, OnlineSession } from '../session.ts';
import { store } from '../store.ts';
import { BOT_NAMES } from '../theme.ts';
import { Modal } from './common.tsx';
import { StatsPanel } from './dialogs.tsx';
import { GameScreen } from './game.tsx';
import { DEFAULT_PREFS, LobbyView, MainMenu, OnlineEntry, Rules, SettingsDialog, Setup, type Prefs } from './menu.tsx';
import { matches, UPRIGHT } from './layout.ts';

declare const __ONLINE__: boolean;

type Screen = { s: 'menu' } | { s: 'setup'; mode: 'solo' | 'pass' } | { s: 'online'; code: string } | { s: 'lobby' } | { s: 'game' };
type Panel = 'rules' | 'settings' | 'stats' | null;

const PREFS_KEY = 'settled.prefs';

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<IslandScene | null>(null);
  const [failed, setFailed] = useState(false);
  const [screen, setScreen] = useState<Screen>({ s: 'menu' });
  const [session, setSession] = useState<LocalSession | OnlineSession | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [, setTick] = useState(0);
  const [prefs, setPrefs] = useState<Prefs>(() => ({ ...DEFAULT_PREFS, ...store.read<Partial<Prefs>>(PREFS_KEY, {}) }));
  const gestured = useRef(false);
  const lastSetup = useRef<{ seats: Seat[]; settings: Settings } | null>(null);

  const changePrefs = (next: Prefs) => {
    setPrefs(next);
    store.write(PREFS_KEY, next);
  };

  useEffect(() => {
    try {
      setScene(new IslandScene(canvas.current!));
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
    const first = () => {
      gestured.current = true;
      unlockAudio();
    };
    window.addEventListener('pointerdown', first, { once: true });
  }, []);

  useEffect(() => {
    configureAudio(prefs.effects, prefs.music, gestured.current);
    scene?.setScenery(prefs.scenery);
    if (session instanceof LocalSession) session.speed = prefs.speed;
  }, [prefs, scene, session]);

  const enter = (next: LocalSession | OnlineSession) => {
    session?.close();
    if (next instanceof LocalSession) next.speed = prefs.speed;
    setSession(next);
    setNotice('');
    setScreen({ s: next.kind === 'online' ? 'lobby' : 'game' });
    play('turn');
  };

  const toMenu = () => {
    session?.close();
    setSession(null);
    setLeaving(false);
    setPanel(null);
    setScreen({ s: 'menu' });
  };

  // Invite links open straight into the room.
  useEffect(() => {
    if (!__ONLINE__) return;
    const code = new URLSearchParams(location.search).get('room')?.toUpperCase().slice(0, 5);
    if (!code) return;
    const memory = OnlineSession.remembered();
    if (memory?.code === code) enter(new OnlineSession({ t: 'resume', ...memory }));
    else setScreen({ s: 'online', code });
  }, []);

  // Online rooms move between the lobby and the table on the server's say-so.
  useEffect(() => {
    if (!(session instanceof OnlineSession)) return;
    return session.on((m) => {
      if (m.type === 'lobby') setScreen({ s: 'lobby' });
      else if (m.type === 'update') setScreen({ s: 'game' });
      else if (m.type === 'closed') {
        setNotice(m.message);
        setSession(null);
        setScreen({ s: 'menu' });
      } else if (m.type === 'error') setNotice(m.message);
      setTick((t) => t + 1);
    });
  }, [session]);

  // Behind the menus, computer players settle a live island.
  const attract = !!scene && screen.s !== 'game';
  useEffect(() => {
    if (!attract) return;
    let demo: LocalSession;
    let again: ReturnType<typeof setTimeout>;
    let off = () => {};
    const begin = () => {
      const seats: Seat[] = [0, 1, 2, 3].map((i) => ({ name: BOT_NAMES[i]!, color: i, bot: 'medium' }));
      demo = LocalSession.create(seats, DEFAULT_SETTINGS, { persist: false });
      // Skip ahead so the island already looks lived in.
      demo.fastForward(90);
      demo.speed = 'relaxed';
      scene!.setMode('menu');
      scene!.sync(demo.view!, false);
      off = demo.on((m) => {
        if (m.type !== 'update') return;
        scene!.sync(demo.view!, true);
        if (demo.view!.phase === 'ended') again = setTimeout(() => { off(); demo.close(); begin(); }, 6000);
      });
    };
    begin();
    return () => {
      off();
      clearTimeout(again);
      demo.close();
    };
  }, [attract]);

  useEffect(() => {
    if (!scene) return;
    if (screen.s === 'game') {
      scene.setMode('game');
      if (session?.view) scene.sync(session.view, false);
      return;
    }
    const place = () => {
      const menu = document.querySelector('.menu')?.getBoundingClientRect();
      scene.setInsets(matches(UPRIGHT)
        ? { top: 0, bottom: Math.max(0, window.innerHeight - (menu?.top ?? window.innerHeight * 0.4)), left: 0, right: 0 }
        : { top: 8, bottom: 8, left: menu?.right ?? 440, right: 0 });
    };
    const t = setTimeout(place, 30);
    window.addEventListener('resize', place);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', place);
    };
  }, [screen.s, scene, session]);

  // Keep an open game when the page is republished underneath the player.
  useEffect(() => {
    const hot = (window as unknown as { claude?: { hot?: { snapshot?: (f: () => unknown) => void; data?: { playing?: boolean } } } }).claude?.hot;
    hot?.snapshot?.(() => ({ playing: session?.kind === 'local' }));
    if (hot?.data?.playing && !session) {
      const saved = LocalSession.saved();
      if (saved) enter(LocalSession.restore(saved));
    }
  }, [session]);

  const saved = screen.s === 'menu' ? LocalSession.saved() : null;
  const startLocal = (seats: Seat[], settings: Settings) => {
    lastSetup.current = { seats, settings };
    enter(LocalSession.create(seats, settings));
  };
  const again = () => {
    if (session instanceof OnlineSession) return session.send({ t: 'rematch' });
    const setup = lastSetup.current ?? {
      seats: session!.view!.players.map((p) => ({ name: p.name, color: p.color, bot: p.bot })),
      settings: session!.view!.settings,
    };
    startLocal(setup.seats, setup.settings);
  };

  return (
    <>
      <canvas id="island" ref={canvas} aria-label="The island board" />
      {failed && <div class="fatal panel"><h2>3D graphics are switched off</h2><p>Settled needs WebGL. Turn on hardware acceleration in your browser settings, or try another browser.</p></div>}
      {scene && screen.s === 'menu' && (
        <MainMenu
          online={__ONLINE__}
          canContinue={!!saved}
          canRejoin={__ONLINE__ && !!OnlineSession.remembered()}
          onContinue={() => enter(LocalSession.restore(saved!))}
          onRejoin={() => enter(new OnlineSession({ t: 'resume', ...OnlineSession.remembered()! }))}
          onSolo={() => setScreen({ s: 'setup', mode: 'solo' })}
          onPass={() => setScreen({ s: 'setup', mode: 'pass' })}
          onOnline={() => setScreen({ s: 'online', code: '' })}
          onRules={() => setPanel('rules')}
          onSettings={() => setPanel('settings')}
        />
      )}
      {screen.s === 'setup' && <Setup key={screen.mode} mode={screen.mode} prefs={prefs} onName={(name) => changePrefs({ ...prefs, name })} onBack={toMenu} onStart={startLocal} />}
      {screen.s === 'online' && (
        <OnlineEntry
          prefs={prefs}
          code={screen.code}
          onBack={toMenu}
          onCreate={(name) => { changePrefs({ ...prefs, name }); enter(new OnlineSession({ t: 'create', name })); }}
          onJoin={(code, name) => { changePrefs({ ...prefs, name }); enter(new OnlineSession({ t: 'join', code, name })); }}
        />
      )}
      {screen.s === 'lobby' && session instanceof OnlineSession && <LobbyView session={session} onLeave={toMenu} />}
      {screen.s === 'game' && session && scene && (
        <GameScreen
          key={session.view ? session.view.board.hexes.map((h) => h.terrain + h.number).join() : 'waiting'}
          session={session}
          scene={scene}
          hints={prefs.hints}
          muted={!prefs.effects}
          toggleSound={() => changePrefs({ ...prefs, effects: !prefs.effects })}
          openPanel={setPanel}
          onMenu={() => (session.view?.phase === 'ended' ? toMenu() : setLeaving(true))}
          onAgain={session.kind === 'local' || (session as OnlineSession).isHost ? again : undefined}
        />
      )}

      {notice && screen.s !== 'game' && <div class="toast panel" role="alert" onClick={() => setNotice('')}>{notice}</div>}
      {panel === 'rules' && <Rules onClose={() => setPanel(null)} />}
      {panel === 'settings' && <SettingsDialog prefs={prefs} onChange={changePrefs} onClose={() => setPanel(null)} />}
      {panel === 'stats' && session?.view && <Modal title="Statistics" wide onClose={() => setPanel(null)}><StatsPanel view={session.view} /></Modal>}
      {leaving && (
        <Modal title="Leave this game?" onClose={() => setLeaving(false)}>
          <p>{session?.kind === 'online' ? 'A computer player will take your seat.' : 'Your game is saved on this device. You can continue it from the menu.'}</p>
          <footer>
            <button class="btn ghost" onClick={() => setLeaving(false)}>Keep playing</button>
            <button class="btn primary" onClick={toMenu}>Leave</button>
          </footer>
        </Modal>
      )}
    </>
  );
}

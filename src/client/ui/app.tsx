import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_SETTINGS, type Seat } from '../../engine/game.ts';
import type { Settings } from '../../engine/types.ts';
import type { Config, Me } from '../../shared/api.ts';
import { CODE_LENGTH } from '../../shared/protocol.ts';
import { api, startUp } from '../api.ts';
import { configureAudio, play, unlockAudio } from '../audio.ts';
import type { BoardStyle, BoardView } from '../board.ts';
import { FlatBoard } from '../flat/flat.ts';
import { IslandScene } from '../scene/scene.ts';
import { LocalSession, OnlineSession, type Intent } from '../session.ts';
import { store } from '../store.ts';
import { BOT_NAMES } from '../theme.ts';
import { Modal } from './common.tsx';
import { StatsPanel } from './dialogs.tsx';
import { GameScreen } from './game.tsx';
import { DEFAULT_PREFS, LobbyView, MainMenu, OnlineEntry, Rules, SettingsDialog, Setup, type Prefs } from './menu.tsx';
import { matches, UPRIGHT } from './layout.ts';
import { AccountArea, LeaderboardScreen, ProfileScreen } from './social.tsx';

declare const __ONLINE__: boolean;

type Screen =
  | { s: 'menu' } | { s: 'setup'; mode: 'solo' | 'pass' } | { s: 'online'; code: string } | { s: 'lobby' } | { s: 'game' }
  | { s: 'leaderboard' } | { s: 'profile'; id: string; from: 'menu' | 'leaderboard' };
type Panel = 'rules' | 'settings' | 'stats' | null;

const PREFS_KEY = 'settled.prefs';

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const flatHost = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<IslandScene | null>(null);
  const [flat, setFlat] = useState<FlatBoard | null>(null);
  const [screen, setScreen] = useState<Screen>({ s: 'menu' });
  const [session, setSession] = useState<LocalSession | OnlineSession | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [notice, setNotice] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [, setTick] = useState(0);
  const [prefs, setPrefs] = useState<Prefs>(() => ({ ...DEFAULT_PREFS, ...store.read<Partial<Prefs>>(PREFS_KEY, {}) }));
  const [config, setConfig] = useState<Config | null>(null);
  const gestured = useRef(false);
  const lastSetup = useRef<{ seats: Seat[]; settings: Settings } | null>(null);

  const changePrefs = (next: Prefs) => {
    setPrefs(next);
    store.write(PREFS_KEY, next);
  };
  /** Keeps the typed name for next time; account names are kept by the account. */
  const remember = (name: string) => {
    if (!config?.me && name !== 'Player') changePrefs({ ...prefs, name });
  };

  useEffect(() => {
    const board = new FlatBoard(flatHost.current!);
    board.show(false);
    setFlat(board);
    try {
      setScene(new IslandScene(canvas.current!));
    } catch (error) {
      // Without 3D graphics the flat board carries the whole game.
      console.error(error);
      canvas.current!.style.display = 'none';
    }
    const first = () => {
      gestured.current = true;
      unlockAudio();
    };
    window.addEventListener('pointerdown', first, { once: true });
  }, []);

  // Games are played on the board of the player's choosing; the menus float over the 3D island.
  const backdrop: BoardView | null = scene ?? flat;
  const style: BoardStyle = !scene ? 'flat' : screen.s === 'game' ? prefs.board : '3d';
  const table: BoardView | null = style === '3d' ? scene : flat;
  useLayoutEffect(() => {
    scene?.setActive(style === '3d');
    flat?.show(style === 'flat');
  }, [style, scene, flat]);

  useEffect(() => {
    configureAudio(prefs.effects, prefs.music, gestured.current);
    scene?.setScenery(prefs.scenery);
    flat?.setSky(prefs.scenery);
    if (session instanceof LocalSession) session.speed = prefs.speed;
  }, [prefs, scene, flat, session]);

  const enter = (next: LocalSession | OnlineSession) => {
    session?.close();
    if (next instanceof LocalSession) next.speed = prefs.speed;
    setSession(next);
    setNotice('');
    setScreen({ s: next.kind === 'online' ? 'lobby' : 'game' });
    play('turn');
  };

  const toMenu = () => {
    const played = session?.kind === 'online';
    session?.close();
    setSession(null);
    setLeaving(false);
    setPanel(null);
    setNotice('');
    setScreen({ s: 'menu' });
    // Leaving a table can change your rating and the room you may rejoin.
    if (played) setTimeout(() => void refresh(), 900);
  };

  const online = (intent: Intent, from = config) => enter(new OnlineSession(intent, from?.realtimeUrl ?? null));

  const refresh = async () => {
    try {
      setConfig(await api<Config>('config'));
    } catch (error) {
      console.error(error);
    }
  };
  const changed = (me: Me | null) => setConfig((c) => c && { ...c, me, resume: me ? c.resume : null });

  // Finish any sign-in, then let invite links open straight into their room.
  useEffect(() => {
    if (!__ONLINE__) return;
    void startUp().then(({ config, notice }) => {
      setConfig(config);
      if (notice) setNotice(notice);
      const code = new URLSearchParams(location.search).get('room')?.toUpperCase().slice(0, CODE_LENGTH);
      if (!code) return;
      const memory = OnlineSession.remembered();
      if (memory?.code === code) online({ t: 'resume', ...memory }, config);
      else if (config?.me && config.resume === code) online({ t: 'join', code, name: config.me.name }, config);
      else setScreen({ s: 'online', code });
    });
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
  const attract = !!backdrop && screen.s !== 'game';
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
      scene?.setMode('menu');
      backdrop!.sync(demo.view!, false);
      off = demo.on((m) => {
        if (m.type !== 'update') return;
        backdrop!.sync(demo.view!, true);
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
    if (!backdrop) return;
    if (screen.s === 'game') {
      scene?.setMode('game');
      return;
    }
    const place = () => {
      const menu = document.querySelector('.menu')?.getBoundingClientRect();
      backdrop.setInsets(matches(UPRIGHT)
        ? { top: 0, bottom: Math.max(0, window.innerHeight - (menu?.top ?? window.innerHeight * 0.4)), left: 0, right: 0 }
        : { top: 8, bottom: 8, left: menu?.right ?? 440, right: 0 });
    };
    // Menus grow as rooms, rankings and accounts arrive, and the island moves out of their way.
    const grown = new ResizeObserver(place);
    const t = setTimeout(() => {
      place();
      const menu = document.querySelector('.menu');
      if (menu) grown.observe(menu);
    }, 30);
    window.addEventListener('resize', place);
    return () => {
      clearTimeout(t);
      grown.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [screen.s, backdrop, session]);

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
  const rejoin = () => {
    const memory = OnlineSession.remembered();
    if (memory) online({ t: 'resume', ...memory });
    else if (config?.me && config.resume) online({ t: 'join', code: config.resume, name: config.me.name });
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
      <canvas id="island" ref={canvas} aria-label="The island in 3D" />
      <div ref={flatHost} />
      {backdrop && screen.s === 'menu' && (
        <MainMenu
          online={__ONLINE__}
          canContinue={!!saved}
          canRejoin={__ONLINE__ && (!!OnlineSession.remembered() || !!config?.resume)}
          onContinue={() => enter(LocalSession.restore(saved!))}
          onRejoin={rejoin}
          onLeaderboard={config?.accounts ? () => setScreen({ s: 'leaderboard' }) : undefined}
          account={config && <AccountArea config={config} onProfile={(id) => setScreen({ s: 'profile', id, from: 'menu' })} onError={setNotice} />}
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
          config={config}
          onBack={toMenu}
          onError={setNotice}
          onCreate={(name, listed) => { remember(name); online({ t: 'create', name, listed }); }}
          onJoin={(code, name) => { remember(name); online({ t: 'join', code, name }); }}
          onQuick={(name) => { remember(name); online({ t: 'quick', name }); }}
        />
      )}
      {screen.s === 'lobby' && session instanceof OnlineSession && <LobbyView session={session} config={config} onLeave={toMenu} onError={setNotice} />}
      {screen.s === 'leaderboard' && (
        <LeaderboardScreen me={config?.me ?? null} accounts={!!config?.accounts} onBack={toMenu} onError={setNotice} onPlayer={(id) => setScreen({ s: 'profile', id, from: 'leaderboard' })} />
      )}
      {screen.s === 'profile' && (
        <ProfileScreen key={screen.id} id={screen.id} me={config?.me ?? null} onChanged={changed} onError={setNotice} onBack={() => setScreen(screen.from === 'leaderboard' ? { s: 'leaderboard' } : { s: 'menu' })} />
      )}
      {screen.s === 'game' && session && table && (
        <GameScreen
          key={session.view ? session.view.board.hexes.map((h) => h.terrain + h.number).join() : 'waiting'}
          session={session}
          table={table}
          boardStyle={style}
          onBoardStyle={scene ? (board) => changePrefs({ ...prefs, board }) : undefined}
          hints={prefs.hints}
          muted={!prefs.effects}
          toggleSound={() => changePrefs({ ...prefs, effects: !prefs.effects })}
          accounts={!!config?.accounts}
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

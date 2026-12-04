// Title screen, game setup, online lobby, rules and settings.
import type { ComponentChildren, JSX } from 'preact';
import { useState } from 'preact/hooks';
import { DEFAULT_SETTINGS, type Seat } from '../../engine/game.ts';
import { COSTS, RESOURCES, CARD_KINDS, type BotLevel, type Settings } from '../../engine/types.ts';
import type { Config } from '../../shared/api.ts';
import { CODE_LENGTH, MAX_NAME } from '../../shared/protocol.ts';
import type { BoardStyle } from '../board.ts';
import type { Scenery } from '../scene/scene.ts';
import type { OnlineSession, Speed } from '../session.ts';
import { CARD_ART, RESOURCE_ART } from '../art.ts';
import { BOT_NAMES, CARD_INFO, PLAYER_COLORS, RESOURCE_INFO } from '../theme.ts';
import { Icon, Modal, Segmented, Toggle } from './common.tsx';
import { CostLine } from './dialogs.tsx';
import { Avatar, OpenRooms, SignInButton } from './social.tsx';

export interface Prefs {
  name: string;
  effects: boolean;
  music: boolean;
  speed: Speed;
  scenery: Scenery;
  hints: boolean;
  /** Flat map seen from above, or the island in 3D. */
  board: BoardStyle;
}

export const DEFAULT_PREFS: Prefs = { name: '', effects: true, music: false, speed: 'normal', scenery: 'day', hints: true, board: 'flat' };

export function MainMenu(props: {
  online: boolean;
  canContinue: boolean;
  canRejoin: boolean;
  onSolo: () => void;
  onPass: () => void;
  onOnline: () => void;
  onContinue: () => void;
  onRejoin: () => void;
  onRules: () => void;
  onSettings: () => void;
  onLeaderboard?: () => void;
  account?: ComponentChildren;
}) {
  const resume = props.canContinue || props.canRejoin;
  return (
    <main class="menu panel">
      <header>
        <div class="fan" aria-hidden="true">
          {RESOURCES.map((r, i) => <img src={RESOURCE_ART[r]} alt="" style={{ '--tilt': (i - 2) * 7, '--lift': (i - 2) ** 2 * 3 } as JSX.CSSProperties} />)}
        </div>
        <h1>Settled</h1>
        <p>Settle the island, trade hard, and raise your forts before your rivals do.</p>
      </header>
      {props.account}
      <nav>
        {props.canRejoin && <button class="btn primary big" onClick={props.onRejoin}>Rejoin your room</button>}
        {props.canContinue && <button class="btn primary big" onClick={props.onContinue}>Continue your game</button>}
        <button class={`btn big ${resume ? 'green' : 'primary'}`} onClick={props.onSolo}>Play against the computer</button>
        {props.online && <button class={`btn big ${resume ? 'blue' : 'green'}`} onClick={props.onOnline}>Play online with friends</button>}
        <button class="btn big blue" onClick={props.onPass}>Pass and play on one screen</button>
        {props.onLeaderboard && <button class="btn big" onClick={props.onLeaderboard}><Icon name="trophy" size={19} />Leaderboard</button>}
        <div class="row">
          <button class="btn" onClick={props.onRules}><Icon name="help" size={17} />How to play</button>
          <button class="btn" onClick={props.onSettings}><Icon name="gear" size={17} />Settings</button>
        </div>
      </nav>
      <footer>2 to 4 players, about 30 minutes. First to the glory target wins.</footer>
    </main>
  );
}

export function SettingsFields({ value, onChange, disabled }: { value: Settings; onChange: (s: Settings) => void; disabled?: boolean }) {
  return (
    <>
      <h3>Length</h3>
      <Segmented label="Glory needed to win" disabled={disabled} value={value.targetGlory} onChange={(targetGlory) => onChange({ ...value, targetGlory })}
        options={[{ value: 8, label: 'Quick, 8' }, { value: 10, label: 'Classic, 10' }, { value: 12, label: 'Epic, 12' }]} />
      <Toggle id="balanced" disabled={disabled} label="Balanced dice" hint="Rolls come from a shuffled deck, so luck evens out." checked={value.balancedDice} onChange={(balancedDice) => onChange({ ...value, balancedDice })} />
      <Toggle id="mercy" disabled={disabled} label="Merciful bandit" hint="Rivals with only 2 glory are left alone." checked={value.mercyBandit} onChange={(mercyBandit) => onChange({ ...value, mercyBandit })} />
      <Toggle id="bighand" disabled={disabled} label="Bigger hands" hint="A seven hits only hands above 9 cards." checked={value.handLimit === 9} onChange={(big) => onChange({ ...value, handLimit: big ? 9 : 7 })} />
    </>
  );
}

interface SeatDraft {
  kind: 'human' | BotLevel;
  name: string;
}

export function Setup(props: { mode: 'solo' | 'pass'; prefs: Prefs; onName: (n: string) => void; onStart: (seats: Seat[], settings: Settings) => void; onBack: () => void }) {
  const pass = props.mode === 'pass';
  const [count, setCount] = useState(pass ? 3 : 4);
  const [color, setColor] = useState(0);
  const [level, setLevel] = useState<BotLevel>('medium');
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [seats, setSeats] = useState<SeatDraft[]>(() => [
    { kind: 'human', name: props.prefs.name },
    { kind: 'human', name: '' },
    { kind: 'human', name: '' },
    { kind: 'medium', name: '' },
  ]);
  const edit = (i: number, change: Partial<SeatDraft>) => setSeats(seats.map((s, j) => (i === j ? { ...s, ...change } : s)));

  const start = () => {
    const colours = [color, ...[0, 1, 2, 3].filter((c) => c !== color)];
    const list: Seat[] = Array.from({ length: count }, (_, i) => {
      const draft = seats[i]!;
      if (pass) {
        const human = draft.kind === 'human';
        return { name: human ? draft.name.trim() || `Player ${i + 1}` : BOT_NAMES[i]!, color: i, bot: human ? null : (draft.kind as BotLevel) };
      }
      return { name: i === 0 ? seats[0]!.name.trim() || 'Player' : BOT_NAMES[i - 1]!, color: colours[i]!, bot: i === 0 ? null : level };
    });
    if (list.every((s) => s.bot)) list[0] = { ...list[0]!, bot: null };
    if (seats[0]!.name.trim()) props.onName(seats[0]!.name.trim());
    props.onStart(list, settings);
  };

  return (
    <main class="menu panel setup">
      <button class="back" onClick={props.onBack}><Icon name="left" size={16} />Back</button>
      <h2>{pass ? 'Pass and play' : 'Against the computer'}</h2>
      <form onSubmit={(e) => { e.preventDefault(); start(); }}>
        <h3>Players</h3>
        <Segmented label="Number of players" value={count} onChange={setCount} options={[2, 3, 4].map((n) => ({ value: n, label: `${n}` }))} />
        {pass ? (
          <div class="seat-list">
            {seats.slice(0, count).map((s, i) => (
              <div class="seat-row">
                <i class="swatch" style={{ background: PLAYER_COLORS[i]!.hex }} />
                <input id={`seat-name-${i}`} aria-label={`Name of player ${i + 1}`} maxLength={MAX_NAME} placeholder={s.kind === 'human' ? `Player ${i + 1}` : BOT_NAMES[i]} disabled={s.kind !== 'human'} value={s.kind === 'human' ? s.name : ''} onInput={(e) => edit(i, { name: e.currentTarget.value })} />
                <select id={`seat-kind-${i}`} aria-label={`Who plays seat ${i + 1}`} value={s.kind} onChange={(e) => edit(i, { kind: e.currentTarget.value as SeatDraft['kind'] })}>
                  <option value="human">Person</option>
                  <option value="easy">Computer, easy</option>
                  <option value="medium">Computer, medium</option>
                  <option value="hard">Computer, hard</option>
                </select>
              </div>
            ))}
          </div>
        ) : (
          <>
            <h3>Your name</h3>
            <input id="your-name" maxLength={MAX_NAME} placeholder="Player" value={seats[0]!.name} onInput={(e) => edit(0, { name: e.currentTarget.value })} />
            <h3>Your banner</h3>
            <div class="swatches" role="radiogroup" aria-label="Your colour">
              {PLAYER_COLORS.map((c, i) => <button type="button" role="radio" aria-checked={color === i} aria-label={c.name} class={color === i ? 'on' : ''} style={{ background: c.hex }} onClick={() => setColor(i)} />)}
            </div>
            <h3>Rivals</h3>
            <Segmented label="Computer strength" value={level} onChange={setLevel} options={[{ value: 'easy', label: 'Easy' }, { value: 'medium', label: 'Medium' }, { value: 'hard', label: 'Hard' }]} />
          </>
        )}
        <SettingsFields value={settings} onChange={setSettings} />
        <div class="foot"><button class="btn primary big" type="submit">Set sail</button></div>
      </form>
    </main>
  );
}

export function OnlineEntry(props: {
  prefs: Prefs;
  code: string;
  config: Config | null;
  onCreate: (name: string, listed: boolean) => void;
  onJoin: (code: string, name: string) => void;
  onQuick: (name: string) => void;
  onBack: () => void;
  onError: (message: string) => void;
}) {
  const me = props.config?.me ?? null;
  const [name, setName] = useState(props.prefs.name);
  const [code, setCode] = useState(props.code);
  const [listed, setListed] = useState(false);
  const who = me?.name ?? (name.trim() || 'Player');
  const invited = !!props.code;
  return (
    <main class="menu panel setup">
      <button class="back" onClick={props.onBack}><Icon name="left" size={16} />Back</button>
      <h2>{invited ? `Join room ${props.code}` : 'Play online'}</h2>
      {me ? (
        <p class="playing-as"><Avatar name={me.name} photo={me.showPhoto ? me.photo : null} />Playing as <b>{me.name}</b></p>
      ) : (
        <>
          <h3>Your name</h3>
          <input id="online-name" maxLength={MAX_NAME} placeholder="Player" value={name} onInput={(e) => setName(e.currentTarget.value)} />
          {props.config?.accounts && <SignInButton room={code.length === CODE_LENGTH ? code : undefined} onError={props.onError} label="Sign in with Google to be ranked" />}
        </>
      )}
      {!invited && (
        <>
          <button class="btn primary big" onClick={() => props.onQuick(who)}>Quick play</button>
          <h3>Join a friend</h3>
        </>
      )}
      <form class="join" onSubmit={(e) => { e.preventDefault(); if (code.length === CODE_LENGTH) props.onJoin(code, who); }}>
        <input id="room-code" aria-label="Room code" class="code" maxLength={CODE_LENGTH} placeholder="CODE" autocomplete="off" value={code} onInput={(e) => setCode(e.currentTarget.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
        <button class={`btn${invited ? ' primary' : ''}`} type="submit" disabled={code.length !== CODE_LENGTH}>Join room</button>
      </form>
      <h3>Or host your own</h3>
      <Toggle id="listed" label="Open to anyone" hint="Lists your room below, and fills it from quick play." checked={listed} onChange={setListed} />
      <button class="btn big green" onClick={() => props.onCreate(who, listed)}>Create a room</button>
      <h3>Open rooms</h3>
      <OpenRooms onJoin={(room) => props.onJoin(room, who)} />
    </main>
  );
}

export function LobbyView({ session, config, onLeave, onError }: { session: OnlineSession; config: Config | null; onLeave: () => void; onError: (message: string) => void }) {
  const lobby = session.lobby;
  const [copied, setCopied] = useState('');
  if (!lobby) return <main class="menu panel"><h2>Reaching the room…</h2><button class="btn ghost" onClick={onLeave}>Cancel</button></main>;
  const host = lobby.you === lobby.host;
  const mine = lobby.seats[lobby.you];
  const link = `${location.origin}${location.pathname}?room=${lobby.code}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied('Link copied');
    } catch {
      setCopied('Select the link below and copy it');
    }
  };
  return (
    <main class="menu panel setup">
      <button class="back" onClick={onLeave}><Icon name="left" size={16} />Leave room</button>
      <h2>Room <span class="code">{lobby.code}</span></h2>
      <button class="btn" onClick={copy}><Icon name="copy" size={16} />Copy invite link</button>
      <p class="link">{copied && <b>{copied}. </b>}{link}</p>
      <h3>Players {lobby.seats.length} of 4</h3>
      <ul class="seat-list">
        {lobby.seats.map((s, i) => (
          <li class="seat-row">
            <Avatar name={s.name} photo={s.photo} banner={PLAYER_COLORS[s.color]!.hex} />
            <span>
              {s.name}{i === lobby.you && ' (you)'}
              <small>{s.bot ? `Computer, ${s.bot}` : !s.connected ? 'Disconnected' : i === lobby.host ? 'Host' : 'Ready'}</small>
            </span>
            {s.member && <span class="ranked" title="This result will count on the leaderboard"><Icon name="star" size={14} />ranked</span>}
            {host && i !== lobby.you && <button class="icon-btn" aria-label={`Remove ${s.name}`} onClick={() => session.send({ t: 'remove', seat: i })}><Icon name="close" size={15} /></button>}
          </li>
        ))}
      </ul>
      {config?.accounts && mine && !mine.member && !config.me && <SignInButton room={lobby.code} before={() => session.stepOut()} onError={onError} label="Sign in so this game counts" />}
      <div class="swatches" role="radiogroup" aria-label="Your colour">
        {PLAYER_COLORS.map((c, i) => <button type="button" role="radio" aria-label={c.name} aria-checked={mine?.color === i} class={mine?.color === i ? 'on' : ''} style={{ background: c.hex }} onClick={() => session.send({ t: 'color', color: i })} />)}
      </div>
      {host && lobby.seats.length < 4 && (
        <div class="add-bot" role="group" aria-label="Add a computer player">
          <h3>Add a computer</h3>
          {(['easy', 'medium', 'hard'] as const).map((l) => <button class="btn small ghost" aria-label={`Add computer, ${l}`} onClick={() => session.send({ t: 'addBot', level: l })}><Icon name="plus" size={14} />{l[0]!.toUpperCase() + l.slice(1)}</button>)}
        </div>
      )}
      <Toggle id="lobby-listed" disabled={!host} label="Open to anyone" hint="Lists this room for strangers and quick play." checked={lobby.listed} onChange={(listed) => session.send({ t: 'listed', listed })} />
      <SettingsFields value={lobby.settings} disabled={!host} onChange={(s) => session.send({ t: 'settings', settings: { ...lobby.settings, ...s } })} />
      <h3>Turn timer</h3>
      <Segmented label="Turn timer" disabled={!host} value={lobby.settings.turnSeconds} onChange={(turnSeconds) => session.send({ t: 'settings', settings: { ...lobby.settings, turnSeconds } })}
        options={[{ value: 0, label: 'Off' }, { value: 45, label: '45s' }, { value: 90, label: '90s' }, { value: 180, label: '3m' }]} />
      <div class="foot">
        {host ? (
          <button class="btn primary big" disabled={lobby.seats.length < 2} onClick={() => session.send({ t: 'start' })}>{lobby.seats.length < 2 ? 'Waiting for a second player' : 'Start the game'}</button>
        ) : (
          <p class="note">The host starts the game.</p>
        )}
      </div>
    </main>
  );
}

export function Rules({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="How to play" onClose={onClose} wide>
      <div class="rules">
        <p>Be the first to reach the glory target, usually 10, on your own turn.</p>
        <h3>The island</h3>
        <p>Each tile gives one resource and carries a number. When the dice match it, every village beside that tile collects 1 card and every fort collects 2. Dots under a number show how often it comes up. Red 6 and 8 come up most.</p>
        <ul class="yields">
          {RESOURCES.map((r) => <li><img src={RESOURCE_ART[r]} alt="" /><span>{RESOURCE_INFO[r].from} give <b>{RESOURCE_INFO[r].label.toLowerCase()}</b></span></li>)}
        </ul>
        <h3>Opening</h3>
        <p>Everyone places two villages, each with a road. The order reverses for the second round, and your second village pays out straight away.</p>
        <h3>Your turn</h3>
        <ol>
          <li>Roll the dice.</li>
          <li>Trade with rivals, or with the bank at 4 for 1. A village on a harbour improves that to 3 or 2 for 1.</li>
          <li>Build, buy an action card, then end your turn.</li>
        </ol>
        <h3>Building</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Build</th><th>Cost</th><th>Gives</th></tr></thead>
            <tbody>
              <tr><td>Road</td><td><CostLine cost={COSTS.road} /></td><td>Reach new corners</td></tr>
              <tr><td>Village</td><td><CostLine cost={COSTS.village} /></td><td>1 glory</td></tr>
              <tr><td>Fort (upgrades a village)</td><td><CostLine cost={COSTS.fort} /></td><td>2 glory, double harvest</td></tr>
              <tr><td>Action card</td><td><CostLine cost={COSTS.card} /></td><td>A surprise</td></tr>
            </tbody>
          </table>
        </div>
        <p>Villages must be at least two roads apart.</p>
        <h3>The bandit</h3>
        <p>On a 7, anyone holding more than 7 cards discards half. The roller then moves the bandit. That tile stops producing, and the roller takes one card from a rival beside it.</p>
        <h3>Action cards</h3>
        <ul class="card-list">{CARD_KINDS.map((k) => <li><img src={CARD_ART[k]} alt="" /><span><b>{CARD_INFO[k].label}.</b> {CARD_INFO[k].text}</span></li>)}</ul>
        <p>Play at most one a turn, and never on the turn you bought it.</p>
        <h3>Titles</h3>
        <p><b>Longest Road</b> (2 glory) goes to the longest unbroken road of 5 or more. <b>Largest Army</b> (2 glory) goes to whoever has played the most knights, at least 3.</p>
        <h3>Controls</h3>
        <p>Scroll or pinch to zoom and drag to look around. On the 3D island, dragging turns it. Press R to roll, E to end your turn, Esc to cancel.</p>
      </div>
    </Modal>
  );
}

export function SettingsDialog({ prefs, onChange, onClose }: { prefs: Prefs; onChange: (p: Prefs) => void; onClose: () => void }) {
  return (
    <Modal title="Settings" onClose={onClose}>
      <Toggle id="fx" label="Sound effects" checked={prefs.effects} onChange={(effects) => onChange({ ...prefs, effects })} />
      <Toggle id="music" label="Ambient music" checked={prefs.music} onChange={(music) => onChange({ ...prefs, music })} />
      <Toggle id="hints" label="Placement advice" hint="Gold markers show the three strongest opening spots." checked={prefs.hints} onChange={(hints) => onChange({ ...prefs, hints })} />
      <h3>Board</h3>
      <Segmented label="Board" value={prefs.board} onChange={(board) => onChange({ ...prefs, board })} options={[{ value: 'flat', label: 'Flat map' }, { value: '3d', label: '3D island' }]} />
      <h3>Sky</h3>
      <Segmented label="Sky" value={prefs.scenery} onChange={(scenery) => onChange({ ...prefs, scenery })} options={[{ value: 'day', label: 'Bright day' }, { value: 'dusk', label: 'Dusk' }, { value: 'storm', label: 'Stormy night' }]} />
      <h3>Computer pace</h3>
      <Segmented label="Computer pace" value={prefs.speed} onChange={(speed) => onChange({ ...prefs, speed })} options={[{ value: 'relaxed', label: 'Relaxed' }, { value: 'normal', label: 'Normal' }, { value: 'fast', label: 'Fast' }]} />
    </Modal>
  );
}

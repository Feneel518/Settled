// The in-game screen: turns what the player taps into actions, and game events
// into motion and sound.
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { spotScore } from '../../bot/bot.ts';
import { total } from '../../engine/bag.ts';
import { banditSpots, canAfford, canPlayCard, fortSpots, roadSpots, victimsAt, villageSpots } from '../../engine/queries.ts';
import { CARD_KINDS, COSTS, RESOURCES, type Action, type Bag, type CardKind, type GameEvent, type GameView, type Resource } from '../../engine/types.ts';
import { BACK_ART, CARD_ART, RESOURCE_ART } from '../art.ts';
import { UI_ICON } from '../sprites.ts';
import { play, type Sound } from '../audio.ts';
import type { BoardStyle, BoardView, Target } from '../board.ts';
import { LocalSession, OnlineSession, type Session } from '../session.ts';
import { signed } from './social.tsx';
import { CARD_INFO, RESOURCE_INFO } from '../theme.ts';
import { Icon, Modal, Segmented } from './common.tsx';
import { CardDialog, CostLine, DiscardDialog, IncomingOffer, MyOffer, VictimDialog, Victory } from './dialogs.tsx';
import { TradeBar } from './tradebar.tsx';
import { emptyBag } from '../../engine/bag.ts';
import { matches, SIDEWAYS, UPRIGHT } from './layout.ts';
import { Bank, describe, Dice, Feed, PlayerCard, seatStyle, type FeedEntry } from './parts.tsx';

type Dialog = { d: 'victim'; hex: number } | { d: 'card'; kind: CardKind } | null;

interface Props {
  session: Session;
  /** The board in use, flat or 3D. */
  table: BoardView;
  boardStyle: BoardStyle;
  /** Absent when this device cannot draw the 3D island. */
  onBoardStyle?: (style: BoardStyle) => void;
  hints: boolean;
  muted: boolean;
  onMenu: () => void;
  onAgain?: () => void;
  /** This server keeps accounts and a leaderboard. */
  accounts?: boolean;
  openPanel: (panel: 'rules' | 'settings' | 'stats') => void;
  toggleSound: () => void;
}

let entryId = 0;

type Point = { x: number; y: number };

/** The middle of an element on screen, or null when it is hidden. */
function centre(el: Element | null): Point | null {
  const box = el?.getBoundingClientRect();
  return box && box.width ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
}

/** One card gliding across the screen: it lifts, hangs a moment, then lands. */
function fly(from: Point, to: Point, art: string, delay: number, onLand?: () => void): void {
  const el = document.createElement('div');
  el.className = 'flyer';
  const img = el.appendChild(document.createElement('img'));
  img.src = art;
  img.alt = '';
  document.body.appendChild(el);
  const motion = el.animate(
    [
      { transform: `translate(${from.x}px, ${from.y}px) scale(.4)`, opacity: 0 },
      { transform: `translate(${from.x}px, ${from.y - 30}px) scale(1.15)`, opacity: 1, offset: 0.25 },
      { transform: `translate(${from.x}px, ${from.y - 34}px) scale(1.05)`, opacity: 1, offset: 0.4 },
      { transform: `translate(${to.x}px, ${to.y}px) scale(.85)`, opacity: 1, offset: 0.96 },
      { transform: `translate(${to.x}px, ${to.y}px) scale(.85)`, opacity: 0 },
    ],
    { duration: 1000, delay, easing: 'cubic-bezier(.45,0,.3,1)', fill: 'both' },
  );
  motion.onfinish = () => {
    el.remove();
    onLand?.();
  };
}

/** Where a card goes: your hand, a rival's seat, or the bank. */
type Spot = { hand: Resource } | { seat: number } | 'bank';
/** A card on its way, planned while the screen still shows where it starts. */
type Flight = { from: Point; to: Spot; art: string; arrive: Resource | null; seat: number | null; delay: number };


function soundFor(e: GameEvent, you: number | null): Sound | null {
  switch (e.k) {
    case 'dice': return 'dice';
    case 'build': return 'build';
    case 'bandit': return 'bandit';
    case 'buyCard':
    case 'playCard': return 'card';
    case 'harvest': return 'coin';
    case 'trade':
    case 'bankTrade': return 'trade';
    case 'offer': return e.player === you ? null : 'trade';
    case 'turn': return e.player === you ? 'turn' : null;
    case 'win': return 'win';
    default: return null;
  }
}

function promptFor(view: GameView, canBuild: boolean, session: Session): string {
  const me = view.you;
  const actor = view.players[view.current]!.name;
  if (view.phase === 'ended') return `${view.players[view.winner!]!.name} rules the island`;
  if (view.phase === 'discard') {
    if (me !== null && view.pendingDiscards[me]!) return 'Discard half your cards';
    return 'Waiting for rivals to discard';
  }
  if (me !== view.current) {
    if (view.trade && me !== null && view.trade.replies[me] === 'pending') return `${actor} wants to trade`;
    const doing = view.phase === 'setupVillage' || view.phase === 'setupRoad' ? 'is settling' : view.phase === 'bandit' ? 'is moving the bandit' : 'is playing';
    return session.cover !== null ? 'Pass the device' : `${actor} ${doing}`;
  }
  if (view.phase === 'setupVillage') return view.setupStep >= view.players.length ? 'Place your second village. It pays out at once' : 'Place your first village';
  if (view.phase === 'setupRoad') return 'Lay a road from your new village';
  if (view.phase === 'bandit') return 'Choose a tile for the bandit';
  if (view.freeRoads) return `Lay ${view.freeRoads} free road${view.freeRoads > 1 ? 's' : ''}`;
  if (view.phase === 'preRoll') return 'Your turn. Roll the dice';
  if (view.trade) return 'Waiting on your offer';
  return canBuild ? 'Tap a glowing spot to build' : 'Trade, buy a card, or end your turn';
}

/** A cost spelled out, as in "1 wood and 1 brick". */
function recipe(cost: Bag): string {
  const parts = RESOURCES.filter((r) => cost[r]).map((r) => `${cost[r]} ${RESOURCE_INFO[r].label.toLowerCase()}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]!;
}

/** Why a build, card or trade button cannot be used right now; empty when it can. */
function blocked(view: GameView, what: 'road' | 'village' | 'fort' | 'card' | 'trade'): string {
  const me = view.you;
  const hand = me === null ? null : view.players[me]!.hand;
  if (view.phase === 'ended') return 'The game is over';
  if (me === null || !hand || view.current !== me) return 'Wait for your turn';
  if (view.phase === 'setupVillage' || view.phase === 'setupRoad') return 'Place your opening villages and roads first';
  if (view.phase === 'preRoll') return 'Roll the dice first';
  if (view.phase !== 'main') return 'Finish with the bandit first';
  if (view.freeRoads) return 'Lay your free roads first';
  if (what === 'trade') return view.trade ? 'Your offer is still open' : total(hand) ? '' : 'You have no cards to trade';
  if (what === 'card') return !view.deckCount ? 'No action cards are left' : canAfford(hand, 'card') ? '' : `An action card needs ${recipe(COSTS.card)}`;
  const player = view.players[me]!;
  if (!{ road: player.roadsLeft, village: player.villagesLeft, fort: player.fortsLeft }[what]) return `You have no ${what}s left`;
  if (!canAfford(hand, what)) return `A ${what} needs ${recipe(COSTS[what])}`;
  const spots = what === 'road' ? roadSpots(view, me) : what === 'village' ? villageSpots(view, me) : fortSpots(view, me);
  if (spots.length) return '';
  return what === 'fort' ? 'Build a village to upgrade first' : what === 'village' ? 'Reach a free corner with a road first' : 'There is no room for another road';
}

function Countdown({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  return <b class={`countdown${left <= 10 ? ' low' : ''}`}>{left}s</b>;
}

/** What an online game did to your rating. */
function Standing({ session, seat }: { session: OnlineSession; seat: number }) {
  const change = session.ratings?.[seat];
  if (change) {
    const gain = change.after - change.before;
    return <p class="standing">Your rating went from {change.before} to <b>{change.after}</b> <span class={gain < 0 ? 'down' : 'up'}>{signed(gain)}</span></p>;
  }
  if (!session.ranked) return <p class="standing">This game did not count for the leaderboard. Sign in before a game starts to be ranked.</p>;
  return null;
}

export function GameScreen(props: Props) {
  const { session, table } = props;
  const [, setVersion] = useState(0);
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  const [feedOpen, setFeedOpen] = useState(() => window.innerWidth > 1080);
  const [pending, setPending] = useState<Target | null>(null);
  const [trading, setTrading] = useState(false);
  // Cards on their way to your hand: they are counted only once they land.
  const inFlight = useRef<Bag>(emptyBag());
  const toSeat = useRef<number[]>([]);
  const [give, setGive] = useState<Bag>(emptyBag());
  const [want, setWant] = useState<Bag>(emptyBag());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const [spin, setSpin] = useState(0);
  const [showEnd, setShowEnd] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [reveal, setReveal] = useState<{ id: number; kind: CardKind } | null>(null);
  const hud = useRef<HTMLDivElement>(null);
  const bump = () => setVersion((v) => v + 1);

  const say = (text: string) => setToast({ id: Date.now(), text });

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast?.id]);

  useEffect(() => {
    if (!reveal) return;
    const t = setTimeout(() => setReveal(null), 2800);
    return () => clearTimeout(t);
  }, [reveal?.id]);

  useEffect(() => {
    if (session.view) table.sync(session.view, false);
    const off = session.on((m) => {
      if (m.type === 'error') {
        play('error');
        say(m.message);
      } else if (m.type === 'chat') {
        play('click');
        if (window.innerWidth <= 1080) say(`${m.line.name}: ${m.line.text}`);
      } else if (m.type === 'update' && session.view) {
        const view = session.view;
        table.sync(view, m.fresh);
        if (m.fresh) {
          table.effects(m.events, view);
          const heard = new Set(m.events.map((e) => soundFor(e, view.you)));
          for (const s of heard) if (s) play(s);
          if (m.events.some((e) => e.k === 'dice')) setSpin((n) => n + 1);
          if (m.events.some((e) => e.k === 'win')) setShowEnd(true);
          for (const e of m.events) if (e.k === 'buyCard' && e.player === view.you && e.card) setReveal({ id: ++entryId, kind: e.card });
          const flights = planFlights(m.events, view);
          for (const f of flights) {
            if (f.arrive) inFlight.current[f.arrive]++;
            if (f.seat !== null) toSeat.current[f.seat] = (toSeat.current[f.seat] ?? 0) + 1;
          }
          requestAnimationFrame(() => launch(flights));
        }
        const lines: FeedEntry[] = [];
        for (const e of m.events) {
          if (e.k === 'turn') lines.push({ id: ++entryId, turn: true, body: e.player === view.you ? 'Your turn' : `${view.players[e.player]!.name}'s turn` });
          else for (const body of describe(e, view)) if (body) lines.push({ id: ++entryId, body });
          if (e.k === 'steal' && e.from === view.you && e.resource) say(`${view.players[e.to]!.name} took your ${RESOURCE_INFO[e.resource].label.toLowerCase()}`);
          if (e.k === 'shortage') say(`The bank is short of ${RESOURCE_INFO[e.resource].label.toLowerCase()}`);
        }
        if (lines.length) setFeed((f) => [...f, ...lines].slice(-120));
      }
      bump();
    });
    return () => {
      off();
      table.setTargets([], 0, null);
      table.setHints([]);
    };
  }, [session, table]);

  /** Where a spot sits on screen right now. Off-screen spots fall back to the top of the board. */
  function locate(spot: Spot): Point {
    const el = spot === 'bank' ? document.querySelector('.bank') : 'hand' in spot ? document.querySelector(`.hand [data-res="${spot.hand}"]`) ?? document.querySelector('.hand') : document.querySelector(`[data-seat="${spot.seat}"]`);
    return centre(el) ?? { x: window.innerWidth / 2, y: 70 };
  }

  /** Reads every card movement from the events while the old screen still shows where each starts. */
  function planFlights(events: GameEvent[], view: GameView): Flight[] {
    const me = view.you;
    const out: Flight[] = [];
    const at = (seat: number, r: Resource | null): Spot => (seat === me && r ? { hand: r } : { seat });
    const art = (r: Resource | null) => (r ? RESOURCE_ART[r] : BACK_ART.resource);
    const send = (from: Point, to: Spot, r: Resource | null, n: number, start: number, seen = true) => {
      for (let i = 0; i < n && out.length < 16; i++) {
        const seat = to === 'bank' ? null : 'hand' in to ? me : to.seat;
        out.push({ from, to, art: art(seen ? r : null), arrive: typeof to === 'object' && 'hand' in to ? to.hand : null, seat, delay: start + i * 110 });
      }
    };
    const seatPoint = (seat: number, r: Resource | null) => locate(at(seat, r));
    for (const e of events) {
      if (e.k === 'gain') {
        let order = 0;
        for (const g of e.gains) {
          const from = table.screenPoint('hex', g.hex);
          if (from) send(from, at(g.player, g.resource), g.resource, g.n, 350 + order++ * 110);
        }
      } else if (e.k === 'bankTrade') {
        send(seatPoint(e.player, e.give), 'bank', e.give, e.paid, 0);
        send(locate('bank'), at(e.player, e.get), e.get, e.count, 650);
      } else if (e.k === 'trade') {
        let order = 0;
        for (const r of RESOURCES) if (e.give[r]) send(seatPoint(e.from, r), at(e.to, r), r, e.give[r], order++ * 160);
        for (const r of RESOURCES) if (e.want[r]) send(seatPoint(e.to, r), at(e.from, r), r, e.want[r], 500 + order++ * 160);
      } else if (e.k === 'steal' && e.from !== e.to) {
        const seen = e.from === me || e.to === me;
        send(seatPoint(e.from, e.resource), at(e.to, seen ? e.resource : null), e.resource, 1, 250, seen);
      }
    }
    return out;
  }

  function launch(flights: Flight[]): void {
    for (const f of flights) {
      fly(f.from, locate(f.to), f.art, f.delay, () => {
        if (f.arrive) inFlight.current[f.arrive] = Math.max(0, inFlight.current[f.arrive] - 1);
        if (f.seat !== null) toSeat.current[f.seat] = Math.max(0, (toSeat.current[f.seat] ?? 0) - 1);
        bump();
      });
    }
    if (flights.some((f) => f.arrive)) setTimeout(() => play('coin'), 1150);
  }

  const view = session.view;
  const me = view?.you ?? null;
  const mine = !!view && me !== null && view.current === me && view.phase !== 'ended';
  const act = (a: Action) => session.act(a);
  const closeTrade = () => {
    setTrading(false);
    setGive(emptyBag());
    setWant(emptyBag());
  };

  useEffect(() => {
    setPending(null);
    setDialog(null);
    setReveal(null);
    closeTrade();
  }, [view?.current, view?.phase, me]);

  // A spot chosen on one board is not carried over to the other.
  useEffect(() => setPending(null), [table]);

  // Which spots can be tapped right now.
  let targets: Target[] = [];
  if (view && mine) {
    const vertex = (ids: number[]) => ids.map((id) => ({ kind: 'vertex' as const, id }));
    const edge = (ids: number[]) => ids.map((id) => ({ kind: 'edge' as const, id }));
    if (view.phase === 'setupVillage') targets = vertex(villageSpots(view, me!, true));
    else if (view.phase === 'setupRoad') targets = edge(roadSpots(view, me!, view.lastSetupVillage));
    else if (view.phase === 'bandit') targets = banditSpots(view, me!).map((id) => ({ kind: 'hex' as const, id }));
    else if (view.freeRoads) targets = edge(roadSpots(view, me!));
    else if (view.phase === 'main') {
      // Every spot your cards can pay for lights up at once: tap one to build there.
      if (!blocked(view, 'road')) targets.push(...edge(roadSpots(view, me!)));
      if (!blocked(view, 'village')) targets.push(...vertex(villageSpots(view, me!)));
      if (!blocked(view, 'fort')) targets.push(...fortSpots(view, me!).map((id) => ({ kind: 'upgrade' as const, id })));
    }
  }

  const execute = (t: Target) => {
    if (!view || me === null) return;
    setPending(null);
    table.select(null);
    if (view.phase === 'setupVillage') act({ type: 'placeVillage', vertex: t.id });
    else if (view.phase === 'setupRoad') act({ type: 'placeRoad', edge: t.id });
    else if (view.phase === 'bandit') {
      const victims = victimsAt(view, me, t.id);
      if (victims.length > 1) setDialog({ d: 'victim', hex: t.id });
      else act({ type: 'moveBandit', hex: t.id, victim: victims[0] ?? null });
    } else {
      if (t.kind === 'edge') act({ type: 'buildRoad', edge: t.id });
      else if (t.kind === 'upgrade') act({ type: 'buildFort', vertex: t.id });
      else act({ type: 'buildVillage', vertex: t.id });
    }
  };

  useEffect(() => {
    if (!view) return;
    const colour = me === null ? 0 : view.players[me]!.color;
    // A finger can easily miss, so touch picks ask for confirmation.
    table.setTargets(targets, colour, (t, byTouch) => {
      // Tapping the chosen spot a second time confirms it.
      if (byTouch && !(pending && pending.id === t.id && pending.kind === t.kind)) {
        setPending(t);
        table.select(t);
        play('click');
      } else execute(t);
    });
    const advise = props.hints && mine && view.phase === 'setupVillage';
    table.setHints(advise ? targets.map((t) => ({ id: t.id, score: spotScore(view, me!, t.id) })).sort((a, b) => b.score - a.score).slice(0, 3).map((t) => t.id) : []);
  });

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' || e.metaKey || e.ctrlKey) return;
      if (e.key === 'Escape') {
        setPending(null);
        table.select(null);
      }
      const v = session.view;
      if (!v || v.you !== v.current || dialog) return;
      if (e.key.toLowerCase() === 'r' && v.phase === 'preRoll') act({ type: 'roll' });
      if (e.key.toLowerCase() === 'e' && v.phase === 'main') act({ type: 'endTurn' });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [session, dialog, table]);

  // Keep the island centred in whatever space the panels leave.
  useLayoutEffect(() => {
    const root = hud.current;
    if (!root) return;
    const measure = () => {
      const box = (s: string) => root.querySelector(s)?.getBoundingClientRect();
      const dock = box('.dock');
      const players = box('.players');
      const feedBox = feedOpen && window.innerWidth > 1080 ? box('.feed') : undefined;
      const { clientWidth: W, clientHeight: H } = root;
      // On phones, buttons and dice float just above the dock.
      if (dock) root.style.setProperty('--dock-h', `${Math.round(H - dock.top)}px`);
      if (matches(SIDEWAYS)) {
        // The dock stands at the right, so the island sits between it and the players.
        table.setInsets({ top: 40, bottom: 6, left: players ? players.right + 4 : 0, right: dock ? W - dock.left + 4 : 0 });
      } else if (matches(UPRIGHT)) {
        table.setInsets({ top: (players?.bottom ?? 120) + 38, bottom: dock ? H - dock.top + 46 : 190, left: 0, right: 0 });
      } else {
        // Held cards fan out above a wide dock. Tall screens have a free corner for them; short ones need room.
        const fanned = window.innerWidth >= 1100 && window.innerHeight < 700 && root.querySelector('.special') ? 48 : 0;
        table.setInsets({ top: window.innerWidth >= 1100 ? 92 : 114, bottom: dock ? H - dock.top + 6 + fanned : 150, left: players ? players.right : 0, right: feedBox ? W - feedBox.left : 0 });
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const el of root.querySelectorAll('.dock, .players')) observer.observe(el);
    return () => observer.disconnect();
  }, [table, feedOpen, !!view, !!(view && me !== null && view.players[me]!.cardCount)]);

  if (!view) return <div class="hud loading">Reaching the island…</div>;

  const p = me === null ? null : view.players[me]!;
  const hand = p?.hand ?? null;
  const noCard = blocked(view, 'card');
  const noTrade = blocked(view, 'trade');
  const refuse = (why: string) => {
    play('click');
    say(why);
  };
  const local = session.kind === 'local';
  const online = session instanceof OnlineSession ? session : null;
  const waitingForMe = me !== null && view.phase !== 'ended' && (mine || view.pendingDiscards[me]! > 0 || view.trade?.replies[me] === 'pending');
  const when = `${view.turn ? `Turn ${view.turn}` : 'Settling'}${online?.code ? ` · Room ${online.code}` : ''}`;
  const fromSheet = (then: () => void) => () => {
    setSheet(false);
    then();
  };

  return (
    <div class={`hud${pending ? ' picking' : ''}`} ref={hud}>
      <header class="topbar">
        <span class="brand">Settled</span>
        <span class="turnno">{when}</span>
        <nav>
          {table.turns && (
            <>
              <button class="icon-btn" onClick={() => table.turnBy(-Math.PI / 6)} aria-label="Turn the island left" title="Turn left"><Icon name="left" /></button>
              <button class="icon-btn" onClick={() => table.resetView()} aria-label="Reset the view" title="Reset view"><Icon name="compass" /></button>
              <button class="icon-btn" onClick={() => table.turnBy(Math.PI / 6)} aria-label="Turn the island right" title="Turn right"><Icon name="right" /></button>
            </>
          )}
          {props.onBoardStyle && (
            <button class="icon-btn" onClick={() => props.onBoardStyle!(props.boardStyle === 'flat' ? '3d' : 'flat')} aria-label={props.boardStyle === 'flat' ? 'See the island in 3D' : 'See the flat map'} title={props.boardStyle === 'flat' ? '3D island' : 'Flat map'}>
              <Icon name={props.boardStyle === 'flat' ? 'cube' : 'map'} />
            </button>
          )}
          <button class="icon-btn" onClick={() => setFeedOpen(!feedOpen)} aria-label="Chronicle" title="Chronicle"><Icon name="log" /></button>
          <button class="icon-btn" onClick={() => props.openPanel('stats')} aria-label="Statistics" title="Statistics"><Icon name="stats" /></button>
          <button class="icon-btn" onClick={props.toggleSound} aria-label={props.muted ? 'Turn sound on' : 'Mute'} title="Sound"><Icon name={props.muted ? 'mute' : 'sound'} /></button>
          <button class="icon-btn" onClick={() => props.openPanel('rules')} aria-label="How to play" title="How to play"><Icon name="help" /></button>
          <button class="icon-btn" onClick={() => props.openPanel('settings')} aria-label="Settings" title="Settings"><Icon name="gear" /></button>
          <button class="icon-btn" onClick={props.onMenu} aria-label="Leave the game" title="Main menu"><Icon name="exit" /></button>
        </nav>
      </header>

      <div class="phonebar">
        <button class="round-btn" onClick={() => setSheet(true)} aria-label="Game menu"><img src={UI_ICON.gear} alt="" /></button>
        <button class="round-btn" onClick={() => props.openPanel('rules')} aria-label="How to play"><img src={UI_ICON.book} alt="" /></button>
        <Bank view={view} />
      </div>

      <aside class="players" aria-label="Players">
        {view.players.map((_, seat) => <PlayerCard view={view} seat={seat} away={session.away[seat]} incoming={toSeat.current[seat] ?? 0} />)}
      </aside>

      <div class="prompt" style={seatStyle(view, view.current)}>
        <p role="status">
          <i />
          {promptFor(view, mine && view.phase === 'main' && targets.length > 0, session)}
          {session.deadline && view.phase !== 'ended' && <Countdown deadline={session.deadline} />}
        </p>
        {(pending || (view.phase === 'ended' && !showEnd)) && (
          <span class="confirm">
            {pending && <button class="btn primary small" onClick={() => execute(pending)}><Icon name="check" size={16} />Confirm</button>}
            {pending && <button class="btn small ghost" onClick={() => { setPending(null); table.select(null); }}>Cancel</button>}
            {view.phase === 'ended' && !showEnd && <button class="btn small primary" onClick={() => setShowEnd(true)}>Show results</button>}
          </span>
        )}
      </div>

      <div class="floaters">
        <button class="round-btn" onClick={() => setFeedOpen(!feedOpen)} aria-label={online ? 'Chronicle and chat' : 'Chronicle'}><img src={UI_ICON[online ? 'chat' : 'scroll']} alt="" /></button>
        {table.turns && <button class="round-btn" onClick={() => table.resetView()} aria-label="Reset the view"><Icon name="compass" /></button>}
      </div>

      <aside class={`feed panel${feedOpen ? ' open' : ''}`}>
        <Feed entries={feed} onClose={() => setFeedOpen(false)} chat={online ? { lines: online.chat, send: (text) => online.send({ t: 'chat', text }) } : undefined} />
      </aside>

      {view.trade && mine && <MyOffer view={view} act={act} local={local} actFor={local ? (s, a) => (session as LocalSession).actFor(s, a) : undefined} />}

      {trading && mine && hand && <TradeBar view={view} give={give} want={want} setGive={setGive} setWant={setWant} act={act} onClose={closeTrade} />}
      <footer class={`dock panel${trading ? ' trading' : ''}`}>
        {hand && p ? (
          <div class="hand" aria-label="Your cards">
            {RESOURCES.filter((r) => hand[r] > 0).map((r) => {
              const landed = Math.max(0, hand[r] - inFlight.current[r]);
              const left = landed - (trading ? give[r] : 0);
              const cls = `res${left ? '' : ' none'}${landed ? '' : ' arriving'}${left > 1 ? ' many' : ''}${left > 2 ? ' lots' : ''}`;
              const style = { '--res': RESOURCE_INFO[r].color, '--art': `url("${RESOURCE_ART[r]}")` } as JSX.CSSProperties;
              const face = (
                <>
                  <img src={RESOURCE_ART[r]} alt="" />
                  <b key={left}>{left}</b>
                  <small>{RESOURCE_INFO[r].label}</small>
                </>
              );
              // While trading, a tap moves one card into what you give.
              return trading ? (
                <button type="button" class={cls} data-res={r} style={style} disabled={!left || want[r] > 0} onClick={() => setGive({ ...give, [r]: give[r] + 1 })} aria-label={`Give one ${RESOURCE_INFO[r].label}, ${left} left`}>{face}</button>
              ) : (
                <div class={cls} data-res={r} style={style} title={`${RESOURCE_INFO[r].label}: ${hand[r]}`}>{face}</div>
              );
            })}
            {!total(hand) && !p.cards!.length && <span class="nocards">No cards yet</span>}
            <div class="specials">
              {CARD_KINDS.map((kind) => {
                const n = p.cards!.filter((c) => c.kind === kind).length;
                if (!n) return null;
                return (
                  <button class={`special${canPlayCard(view, me!, kind) ? ' ready' : ''}${n > 1 ? ' many' : ''}${n > 2 ? ' lots' : ''}`} style={{ '--art': `url("${CARD_ART[kind]}")` } as JSX.CSSProperties} onClick={() => setDialog({ d: 'card', kind })} title={CARD_INFO[kind].label} aria-label={`${CARD_INFO[kind].label}, ${n} held`}>
                    <img src={CARD_ART[kind]} alt="" />
                    <span>{CARD_INFO[kind].label}</span>
                    {n > 1 && <b>{n}</b>}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div class="hand watching">{view.phase === 'ended' ? 'The game is over.' : 'Cards are hidden while others play.'}</div>
        )}
        <div class="actions">
          <button class={`action cards${noCard ? ' off' : ''}`} aria-disabled={!!noCard} onClick={() => (noCard ? refuse(noCard) : act({ type: 'buyCard' }))} title={noCard || 'Buy an action card'}>
            <img src={BACK_ART.action} alt="" class="action-art" />
            <span>Buy card<em>{view.deckCount}</em></span>
            <CostLine cost={COSTS.card} />
          </button>
          <button class={`action trade${noTrade ? ' off' : ''}`} aria-disabled={!!noTrade} onClick={() => (noTrade ? refuse(noTrade) : trading ? closeTrade() : setTrading(true))} title={noTrade || 'Trade with rivals or the bank'}>
            <img src={UI_ICON.trade} alt="" class="action-art" />
            <span>Trade</span>
            <span class="cost hint">rivals · bank</span>
          </button>
        </div>
        <div class="turnbox">
          <Dice dice={view.dice} spin={spin} />
          {mine && view.phase === 'preRoll' && !view.freeRoads ? (
            <button class="btn primary big pulse" onClick={() => act({ type: 'roll' })}>Roll dice</button>
          ) : mine && view.phase === 'main' ? (
            <button class="btn green big" onClick={() => act({ type: 'endTurn' })}>End turn</button>
          ) : (
            <button class="btn big" disabled>{view.phase === 'ended' ? 'Finished' : mine && view.phase !== 'discard' ? 'Pick a spot' : waitingForMe ? 'Your move' : 'Waiting'}</button>
          )}
        </div>
      </footer>

      {toast && <div class="toast panel" key={toast.id} role="alert">{toast.text}</div>}
      {reveal && session.cover === null && (
        <div class="reveal panel" key={reveal.id} role="status" onClick={() => setReveal(null)}>
          <img src={CARD_ART[reveal.kind]} alt="" />
          <b>{CARD_INFO[reveal.kind].label}</b>
          <small>{CARD_INFO[reveal.kind].text}</small>
        </div>
      )}

      {sheet && (
        <Modal title="Game menu" onClose={() => setSheet(false)}>
          <p class="note">{when}. First to {view.settings.targetGlory} glory wins.</p>
          {props.onBoardStyle && (
            <Segmented label="Board" value={props.boardStyle} onChange={(style) => fromSheet(() => props.onBoardStyle!(style))()} options={[{ value: 'flat', label: 'Flat map' }, { value: '3d', label: '3D island' }]} />
          )}
          <div class="sheet-list">
            <button class="btn" onClick={fromSheet(() => props.openPanel('stats'))}><Icon name="stats" size={18} />Statistics</button>
            <button class="btn" onClick={props.toggleSound}><Icon name={props.muted ? 'mute' : 'sound'} size={18} />{props.muted ? 'Sound is off' : 'Sound is on'}</button>
            <button class="btn" onClick={fromSheet(() => props.openPanel('settings'))}><Icon name="gear" size={18} />Settings</button>
            <button class="btn ghost danger" onClick={fromSheet(props.onMenu)}><Icon name="exit" size={18} />Leave game</button>
          </div>
        </Modal>
      )}

      {dialog?.d === 'victim' && mine && (
        <VictimDialog view={view} victims={victimsAt(view, me!, dialog.hex)} onClose={() => setDialog(null)} pick={(seat) => { act({ type: 'moveBandit', hex: dialog.hex, victim: seat }); setDialog(null); }} />
      )}
      {dialog?.d === 'card' && hand && <CardDialog view={view} kind={dialog.kind} act={act} onClose={() => setDialog(null)} />}
      {view.phase === 'discard' && me !== null && view.pendingDiscards[me]! > 0 && <DiscardDialog key={view.turn} view={view} act={act} />}
      {view.trade && me !== null && !mine && <IncomingOffer key={view.trade.id} view={view} act={act} />}
      {view.phase === 'ended' && showEnd && <Victory view={view} onClose={() => setShowEnd(false)} onMenu={props.onMenu} onAgain={props.onAgain} standing={online && props.accounts && me !== null ? <Standing session={online} seat={me} /> : undefined} />}

      {session.cover !== null && (
        <div class="cover">
          <div class="panel" style={seatStyle(view, session.cover)}>
            <span class="avatar big">{view.players[session.cover]!.name.slice(0, 1).toUpperCase()}</span>
            <h2>Pass the device to {view.players[session.cover]!.name}</h2>
            <p>Everyone else, look away.</p>
            <button class="btn primary big" onClick={() => (session as LocalSession).reveal()}>Show my cards</button>
          </div>
        </div>
      )}
    </div>
  );
}

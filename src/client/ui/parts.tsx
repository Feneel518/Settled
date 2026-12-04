// Smaller pieces of the in-game screen: dice, player cards, the event feed.
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { total } from '../../engine/bag.ts';
import { RESOURCES, type GameEvent, type GameView } from '../../engine/types.ts';
import { QUICK_CHAT, MAX_CHAT } from '../../shared/protocol.ts';
import type { ChatLine } from '../session.ts';
import { CARD_INFO, PLAYER_COLORS, RESOURCE_INFO } from '../theme.ts';
import { BACK_ART, RESOURCE_ART } from '../art.ts';
import { BagChips, Chip, Icon } from './common.tsx';

const FACING: Record<number, [number, number]> = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
const DOTS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

function Die({ value, spin, red }: { value: number; spin: number; red?: boolean }) {
  const [x, y] = FACING[value]!;
  return (
    <span class={`die${red ? ' red' : ''}`}>
      <span class="cube" style={{ transform: `translateZ(-19px) rotateX(${x + spin * 360}deg) rotateY(${y + spin * (red ? -360 : 360)}deg)` }}>
        {[1, 2, 3, 4, 5, 6].map((face) => (
          <span class={`face f${face}`}>
            {Array.from({ length: 9 }, (_, i) => <i class={DOTS[face]!.includes(i) ? 'dot' : ''} />)}
          </span>
        ))}
      </span>
    </span>
  );
}

export function Dice({ dice, spin }: { dice: [number, number] | null; spin: number }) {
  return (
    <div class={`dice${dice ? '' : ' idle'}`} aria-live="polite" aria-label={dice ? `Rolled ${dice[0] + dice[1]}` : 'Dice not rolled yet'}>
      <Die value={dice?.[0] ?? 5} spin={spin} red />
      <Die value={dice?.[1] ?? 2} spin={spin} />
      {dice && <b class={dice[0] + dice[1] === 7 ? 'seven' : ''}>{dice[0] + dice[1]}</b>}
    </div>
  );
}

export const seatStyle = (view: GameView, seat: number) => ({ '--p': PLAYER_COLORS[view.players[seat]!.color]!.hex }) as JSX.CSSProperties;

export function Name({ view, seat }: { view: GameView; seat: number }) {
  return <b class="pname" style={seatStyle(view, seat)}>{seat === view.you ? 'You' : view.players[seat]!.name}</b>;
}

export function PlayerCard({ view, seat, away }: { view: GameView; seat: number; away?: boolean }) {
  const p = view.players[seat]!;
  const owes = view.pendingDiscards[seat]!;
  const reply = view.trade?.replies[seat];
  const status = away ? 'Away, computer is playing' : p.bot ? `Computer, ${p.bot}` : seat === view.you ? 'You' : 'Player';
  const news = owes ? `Discard ${owes}` :reply === 'yes' ? 'Accepts' : reply === 'no' ? 'Declines' : reply && reply !== 'pending' ? 'Counters' : '';
  const risky = p.handCount > view.settings.handLimit;
  return (
    <div class={`player panel${view.current === seat && view.phase !== 'ended' ? ' active' : ''}${away ? ' away' : ''}`} style={seatStyle(view, seat)} data-seat={seat}>
      <span class="avatar" aria-hidden="true">{p.name.slice(0, 1).toUpperCase()}</span>
      <span class="who">
        <b>{p.name}</b>
        <small class={news ? 'news' : ''}>{news || status}</small>
      </span>
      <span class="glory" title={`Glory ${p.glory} of ${view.settings.targetGlory}`}>
        <b>{p.glory}</b>
        <small>/{view.settings.targetGlory}</small>
      </span>
      <span class="tallies">
        <span class={risky ? 'warn' : ''} title="Resource cards"><img class="mini-card" src={BACK_ART.resource} alt="Resource cards" />{p.handCount}</span>
        <span title="Action cards"><img class="mini-card" src={BACK_ART.action} alt="Action cards" />{p.cardCount}</span>
        <span class={view.roadAward === seat ? 'award' : ''} title={view.roadAward === seat ? 'Holds Longest Road (+2)' : 'Longest road'}><Icon name="road" size={14} />{p.roadLength}</span>
        <span class={view.armyAward === seat ? 'award' : ''} title={view.armyAward === seat ? 'Largest Army (+2)' : 'Knights played'}><Icon name="sword" size={14} />{p.knights}</span>
      </span>
    </div>
  );
}

/** What the bank still holds, which everyone at a real table can see. */
export function Bank({ view }: { view: GameView }) {
  return (
    <div class="bank" aria-label="Cards left in the bank">
      {RESOURCES.map((r) => (
        <span class={`stock${view.bank[r] ? '' : ' out'}`} title={`${RESOURCE_INFO[r].label} left in the bank: ${view.bank[r]}`}>
          <img src={RESOURCE_ART[r]} alt={RESOURCE_INFO[r].label} />
          <b>{view.bank[r]}</b>
        </span>
      ))}
      <span class="stock" title={`Action cards left: ${view.deckCount}`}>
        <img src={BACK_ART.action} alt="Action cards" />
        <b>{view.deckCount}</b>
      </span>
    </div>
  );
}

export interface FeedEntry {
  id: number;
  body: ComponentChildren;
  turn?: boolean;
}

export function describe(e: GameEvent, view: GameView): ComponentChildren[] {
  const N = (seat: number) => <Name view={view} seat={seat} />;
  switch (e.k) {
    case 'dice': return [<>{N(e.player)} rolled <b>{e.dice[0] + e.dice[1]}</b></>];
    case 'gain': {
      const seats = [...new Set(e.gains.map((g) => g.player))];
      return seats.map((seat) => {
        const got = { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 };
        for (const g of e.gains) if (g.player === seat) got[g.resource] += g.n;
        return total(got) ? <>{N(seat)} collected <BagChips bag={got} size={14} /></> : null;
      });
    }
    case 'shortage': return [<>The bank ran short of {RESOURCE_INFO[e.resource].label.toLowerCase()}</>];
    case 'build': return [<>{N(e.player)} built a {e.what}</>];
    case 'discard': return [<>{N(e.player)} discarded {e.count} cards</>];
    case 'bandit': return [<>{N(e.player)} moved the bandit</>];
    case 'steal': return [<>{N(e.to)} robbed {N(e.from)}{e.resource && <> of <Chip r={e.resource} size={14} /></>}</>];
    case 'buyCard': return [<>{N(e.player)} bought an action card{e.card && <>: <b>{CARD_INFO[e.card].label}</b></>}</>];
    case 'playCard': return [<>{N(e.player)} played <b>{CARD_INFO[e.card].label}</b></>];
    case 'harvest': return [<>{N(e.player)} reaped {e.resources.map((r) => <Chip r={r} size={14} />)}</>];
    case 'market': return [<>{N(e.player)} claimed {e.total} <Chip r={e.resource} size={14} /> with Market Grab</>];
    case 'bankTrade': return [<>{N(e.player)} traded <Chip r={e.give} n={e.paid} size={14} /> for <Chip r={e.get} n={e.count} size={14} /></>];
    case 'offer': return [<>{N(e.player)} offered a trade</>];
    case 'trade': return [<>{N(e.from)} gave <BagChips bag={e.give} size={14} /> to {N(e.to)} for <BagChips bag={e.want} size={14} /></>];
    case 'award': {
      const title = e.award === 'road' ? 'Longest Road' : 'Largest Army';
      return [e.player === null ? <>Nobody holds {title} now</> : <>{N(e.player)} claimed <b>{title}</b></>];
    }
    case 'win': return [<>{N(e.player)} won the island</>];
    default: return [];
  }
}

export function Feed(props: { entries: FeedEntry[]; chat?: { lines: ChatLine[]; send: (text: string) => void }; onClose: () => void }) {
  const list = useRef<HTMLOListElement>(null);
  const [draft, setDraft] = useState('');
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [props.entries.length]);
  const say = (text: string) => {
    if (text.trim()) props.chat!.send(text.trim());
    setDraft('');
  };
  return (
    <div class="feed-inner">
      <header>
        <h3>Chronicle</h3>
        <button class="icon-btn feed-close" onClick={props.onClose} aria-label="Hide chronicle"><Icon name="close" size={16} /></button>
      </header>
      <ol ref={list}>
        {props.entries.length === 0 && <li class="empty">Moves will be written here.</li>}
        {props.entries.map((e) => <li key={e.id} class={e.turn ? 'turn-mark' : ''}>{e.body}</li>)}
      </ol>
      {props.chat && (
        <div class="chat">
          <div class="chat-lines">
            {props.chat.lines.slice(-4).map((l) => <p><b class="pname" style={{ '--p': PLAYER_COLORS[l.color]!.hex } as JSX.CSSProperties}>{l.name}</b> {l.text}</p>)}
          </div>
          <div class="quick">{QUICK_CHAT.map((q) => <button onClick={() => say(q)}>{q}</button>)}</div>
          <form onSubmit={(e) => { e.preventDefault(); say(draft); }}>
            <input id="chat-input" maxLength={MAX_CHAT} placeholder="Say something" value={draft} onInput={(e) => setDraft(e.currentTarget.value)} />
            <button class="btn small" type="submit">Send</button>
          </form>
        </div>
      )}
    </div>
  );
}

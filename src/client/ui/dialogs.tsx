// Trading, discarding, card play and the end of the game.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { bag, covers, emptyBag, total } from '../../engine/bag.ts';
import { pips } from '../../engine/board.ts';
import { canPlayCard, harborRate, playableCount } from '../../engine/queries.ts';
import { RESOURCES, type Action, type Bag, type CardKind, type GameView, type Resource, type Terms } from '../../engine/types.ts';
import { CARD_ART, RESOURCE_ART } from '../art.ts';
import { CARD_INFO, RESOURCE_INFO } from '../theme.ts';
import { BagChips, BagPicker, Chip, Icon, Modal, Segmented } from './common.tsx';
import { Name, seatStyle } from './parts.tsx';

type Act = (a: Action) => void;

export function TradeDialog({ view, act, onClose }: { view: GameView; act: Act; onClose: () => void }) {
  const me = view.you!;
  const hand = view.players[me]!.hand!;
  const [tab, setTab] = useState<'players' | 'bank'>('players');
  const [give, setGive] = useState<Bag>(emptyBag());
  const [want, setWant] = useState<Bag>(emptyBag());
  const [from, setFrom] = useState<Resource | null>(null);
  const [to, setTo] = useState<Resource | null>(null);
  const [count, setCount] = useState(1);
  const rate = from ? harborRate(view, me, from) : 4;
  const most = from && to ? Math.max(0, Math.min(Math.floor(hand[from] / rate), view.bank[to])) : 0;
  const n = Math.min(count, Math.max(1, most));
  return (
    <Modal title="Trade" onClose={onClose} wide>
      <Segmented label="Trade with" value={tab} onChange={setTab} options={[{ value: 'players', label: 'Rivals' }, { value: 'bank', label: 'Bank and harbours' }]} />
      {tab === 'players' ? (
        <>
          <h3>You give</h3>
          <BagPicker label="You give" value={give} have={hand} max={(r) => (want[r] ? 0 : hand[r])} onChange={setGive} />
          <h3>You get</h3>
          <BagPicker label="You get" value={want} max={(r) => (give[r] ? 0 : 9)} onChange={setWant} />
          <footer>
            <button class="btn primary" disabled={!total(give) || !total(want)} onClick={() => { act({ type: 'offerTrade', give, want }); onClose(); }}>Offer to everyone</button>
          </footer>
        </>
      ) : (
        <>
          <h3>Pay with</h3>
          <div class="choices five">
            {RESOURCES.map((r) => {
              const need = harborRate(view, me, r);
              return (
                <button class={`choice${from === r ? ' on' : ''}`} disabled={hand[r] < need} onClick={() => { setFrom(r); setCount(1); if (to === r) setTo(null); }}>
                  <img src={RESOURCE_ART[r]} alt={RESOURCE_INFO[r].label} />
                  <b>{need}:1</b>
                  <small>you have {hand[r]}</small>
                </button>
              );
            })}
          </div>
          <h3>Receive</h3>
          <div class="choices five">
            {RESOURCES.map((r) => (
              <button class={`choice${to === r ? ' on' : ''}`} disabled={r === from || view.bank[r] === 0} onClick={() => { setTo(r); setCount(1); }}>
                <img src={RESOURCE_ART[r]} alt="" />
                <b>{RESOURCE_INFO[r].label}</b>
                <small>bank {view.bank[r]}</small>
              </button>
            ))}
          </div>
          <footer>
            {most > 1 && (
              <span class="stepper">
                <button class="icon-btn" aria-label="Fewer" disabled={n <= 1} onClick={() => setCount(n - 1)}><Icon name="minus" /></button>
                <b>{n}</b>
                <button class="icon-btn" aria-label="More" disabled={n >= most} onClick={() => setCount(n + 1)}><Icon name="plus" /></button>
              </span>
            )}
            <button class="btn primary" disabled={!from || !to || most < 1} onClick={() => { act({ type: 'bankTrade', give: from!, get: to!, count: n }); onClose(); }}>
              {from && to ? `Trade ${rate * n} ${RESOURCE_INFO[from].label.toLowerCase()} for ${n} ${RESOURCE_INFO[to].label.toLowerCase()}` : 'Choose both sides'}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}

function Exchange({ out, back, outLabel = 'You give', backLabel = 'You get' }: { out: Bag; back: Bag; outLabel?: string; backLabel?: string }) {
  return (
    <div class="exchange">
      <span><small>{outLabel}</small><BagChips bag={out} size={20} /></span>
      <Icon name="trade" />
      <span><small>{backLabel}</small><BagChips bag={back} size={20} /></span>
    </div>
  );
}

/** Your own open offer, with everyone's answers. */
export function MyOffer({ view, act, actFor, local }: { view: GameView; act: Act; actFor?: (seat: number, a: Action) => void; local: boolean }) {
  const t = view.trade!;
  const me = view.you!;
  const hand = view.players[me]!.hand!;
  return (
    <section class="offer panel" aria-label="Your trade offer">
      <Exchange out={t.give} back={t.want} />
      <ul>
        {t.replies.map((reply, seat) => {
          if (reply === null) return null;
          const atTable = local && !view.players[seat]!.bot;
          const counter = typeof reply === 'object' ? (reply as Terms) : null;
          return (
            <li style={seatStyle(view, seat)}>
              <Name view={view} seat={seat} />
              {reply === 'pending' && !atTable && <em>thinking…</em>}
              {reply === 'pending' && atTable && (
                <span class="row">
                  <button class="btn small" onClick={() => actFor!(seat, { type: 'replyTrade', reply: 'yes' })}>Accepts</button>
                  <button class="btn small ghost" onClick={() => actFor!(seat, { type: 'replyTrade', reply: 'no' })}>Declines</button>
                </span>
              )}
              {reply === 'no' && <em>declined</em>}
              {reply === 'yes' && <button class="btn small primary" disabled={!covers(hand, t.give)} onClick={() => act({ type: 'confirmTrade', partner: seat })}>Trade</button>}
              {counter && (
                <span class="row">
                  <Exchange out={counter.give} back={counter.want} outLabel="give" backLabel="get" />
                  <button class="btn small primary" disabled={!covers(hand, counter.give)} onClick={() => act({ type: 'confirmTrade', partner: seat })}>Accept</button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <button class="btn small ghost" onClick={() => act({ type: 'cancelTrade' })}>Withdraw offer</button>
    </section>
  );
}

/** Someone else's offer waiting for your answer. */
export function IncomingOffer({ view, act }: { view: GameView; act: Act }) {
  const t = view.trade!;
  const me = view.you!;
  const hand = view.players[me]!.hand!;
  const [countering, setCountering] = useState(false);
  // Counter terms from this player's side of the table.
  const [give, setGive] = useState<Bag>(() => bag(Object.fromEntries(RESOURCES.map((r) => [r, Math.min(t.want[r], hand[r])]))));
  const [get, setGet] = useState<Bag>(t.give);
  const reply = t.replies[me];
  if (reply !== 'pending') {
    return (
      <section class="offer panel">
        <p>Answer sent. <Name view={view} seat={view.current} /> is deciding.</p>
        {reply !== 'no' && <button class="btn small ghost" onClick={() => act({ type: 'replyTrade', reply: 'no' })}>Take it back</button>}
      </section>
    );
  }
  return (
    <Modal title={`${view.players[view.current]!.name} offers a trade`} peek wide={countering}>
      {countering ? (
        <>
          <h3>You give</h3>
          <BagPicker label="You give" value={give} have={hand} max={(r) => (get[r] ? 0 : hand[r])} onChange={setGive} />
          <h3>You get</h3>
          <BagPicker label="You get" value={get} max={(r) => (give[r] ? 0 : view.players[view.current]!.handCount)} onChange={setGet} />
          <footer>
            <button class="btn ghost" onClick={() => setCountering(false)}>Back</button>
            <button class="btn primary" disabled={!total(give) || !total(get)} onClick={() => act({ type: 'replyTrade', reply: { give: get, want: give } })}>Send counter-offer</button>
          </footer>
        </>
      ) : (
        <>
          <Exchange out={t.want} back={t.give} />
          {!covers(hand, t.want) && <p class="note">You don't hold the cards they want.</p>}
          <footer>
            <button class="btn ghost" onClick={() => act({ type: 'replyTrade', reply: 'no' })}>Decline</button>
            <button class="btn" disabled={!total(hand)} onClick={() => setCountering(true)}>Counter</button>
            <button class="btn primary" disabled={!covers(hand, t.want)} onClick={() => act({ type: 'replyTrade', reply: 'yes' })}>Accept</button>
          </footer>
        </>
      )}
    </Modal>
  );
}

export function DiscardDialog({ view, act }: { view: GameView; act: Act }) {
  const hand = view.players[view.you!]!.hand!;
  const owed = view.pendingDiscards[view.you!]!;
  const [cards, setCards] = useState<Bag>(emptyBag());
  return (
    <Modal title={`The bandit strikes: discard ${owed}`} peek wide>
      <p class="note">You hold more than {view.settings.handLimit} cards.</p>
      <BagPicker label="Cards to discard" value={cards} have={hand} max={(r) => Math.min(hand[r], cards[r] + owed - total(cards))} onChange={setCards} />
      <footer>
        <button class="btn primary" disabled={total(cards) !== owed} onClick={() => act({ type: 'discard', cards })}>Discard {total(cards)} of {owed}</button>
      </footer>
    </Modal>
  );
}

export function VictimDialog({ view, victims, pick, onClose }: { view: GameView; victims: number[]; pick: (seat: number) => void; onClose: () => void }) {
  return (
    <Modal title="Rob which rival?" onClose={onClose}>
      <div class="choices">
        {victims.map((seat) => (
          <button class="choice person" style={seatStyle(view, seat)} onClick={() => pick(seat)}>
            <span class="avatar">{view.players[seat]!.name.slice(0, 1).toUpperCase()}</span>
            <b>{view.players[seat]!.name}</b>
            <small>{view.players[seat]!.handCount} cards, {view.players[seat]!.glory} glory</small>
          </button>
        ))}
      </div>
    </Modal>
  );
}

export function CardDialog({ view, kind, act, onClose }: { view: GameView; kind: CardKind; act: Act; onClose: () => void }) {
  const me = view.you!;
  const [picked, setPicked] = useState<Bag>(emptyBag());
  const playable = canPlayCard(view, me, kind);
  const why = kind === 'monument' ? 'Monuments count on their own. There is nothing to play.'
    : view.current !== me ? 'You can play this on your turn.'
    : playableCount(view, me, kind) === 0 ? 'Bought this turn. You can play it from your next turn.'
    : view.playedCardThisTurn ? 'Only one action card each turn.'
    : view.trade ? 'Close your trade offer first.'
    : kind === 'builder' ? 'There is nowhere to lay a road.' : 'Not possible right now.';
  const done = (a: Action) => { act(a); onClose(); };
  const needed = Math.min(2, total(view.bank));
  return (
    <Modal title={CARD_INFO[kind].label} onClose={onClose} wide={kind === 'harvest' || kind === 'market'}>
      <div class="card-detail">
        <img src={CARD_ART[kind]} alt="" />
        <div>
          <p>{CARD_INFO[kind].text}</p>
          {!playable && <p class="note">{why}</p>}
        </div>
      </div>
      {playable && kind === 'harvest' && (
        <>
          <BagPicker label="Resources to take" value={picked} max={(r) => Math.min(view.bank[r], picked[r] + needed - total(picked))} onChange={setPicked} />
          <footer>
            <button class="btn primary" disabled={total(picked) !== needed} onClick={() => {
              const list = RESOURCES.flatMap((r) => Array<Resource>(picked[r]).fill(r));
              done({ type: 'playHarvest', resources: [list[0]!, list[1] ?? list[0]!] });
            }}>Reap the harvest</button>
          </footer>
        </>
      )}
      {playable && kind === 'market' && (
        <div class="choices five">
          {RESOURCES.map((r) => (
            <button class="choice" onClick={() => done({ type: 'playMarket', resource: r })}>
              <img src={RESOURCE_ART[r]} alt="" />
              <b>{RESOURCE_INFO[r].label}</b>
              <small>claim all</small>
            </button>
          ))}
        </div>
      )}
      {playable && (kind === 'knight' || kind === 'builder') && (
        <footer>
          <button class="btn primary" onClick={() => done({ type: kind === 'knight' ? 'playKnight' : 'playBuilder' })}>Play card</button>
        </footer>
      )}
    </Modal>
  );
}

export function StatsPanel({ view }: { view: GameView }) {
  const rolls = view.stats.rolls.slice(2);
  const count = rolls.reduce((a, b) => a + b, 0);
  const peak = Math.max(1, ...rolls, (count * 6) / 36);
  return (
    <div class="stats">
      <h3>Dice rolled, {count} times</h3>
      <div class="histogram">
        {rolls.map((n, i) => (
          <span title={`${i + 2}: rolled ${n} times, expected about ${((count * pips(i + 2)) / 36).toFixed(1)}`}>
            <small>{n}</small>
            <span class="track">
              <i class={i + 2 === 7 ? 'seven' : ''} style={{ height: `${(n / peak) * 100}%` }} />
              <u style={{ bottom: `${((count * pips(i + 2)) / 36 / peak) * 100}%` }} />
            </span>
            <b>{i + 2}</b>
          </span>
        ))}
      </div>
      <p class="note">Orange marks show the average luck would give.</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Player</th><th>Collected</th><th>Blocked</th><th>Robberies</th><th>Trades</th></tr></thead>
          <tbody>
            {view.players.map((_, i) => (
              <tr><td><Name view={view} seat={i} /></td><td>{view.stats.produced[i]}</td><td>{view.stats.blocked[i]}</td><td>{view.stats.stolen[i]}</td><td>{view.stats.trades[i]}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Victory(props: { view: GameView; onClose: () => void; onMenu: () => void; onAgain?: () => void; standing?: ComponentChildren }) {
  const { view } = props;
  const winner = view.winner!;
  const order = view.players.map((_, i) => i).sort((a, b) => view.players[b]!.glory - view.players[a]!.glory);
  return (
    <Modal title={winner === view.you ? 'The island is yours' : `${view.players[winner]!.name} rules the island`} onClose={props.onClose} wide>
      <ol class="standings">
        {order.map((seat) => {
          const p = view.players[seat]!;
          const villages = view.buildings.filter((b) => b?.owner === seat && b.type === 'village').length;
          const forts = view.buildings.filter((b) => b?.owner === seat && b.type === 'fort').length;
          const monuments = p.cards?.filter((c) => c.kind === 'monument').length ?? 0;
          const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
          const parts = [count(villages, 'village'), count(forts, 'fort'), view.roadAward === seat && 'Longest Road', view.armyAward === seat && 'Largest Army', monuments > 0 && count(monuments, 'monument')].filter(Boolean);
          return (
            <li class={seat === winner ? 'won' : ''} style={seatStyle(view, seat)}>
              {seat === winner ? <Icon name="crown" /> : <span />}
              <span><Name view={view} seat={seat} /><small>{parts.join(', ')}</small></span>
              <b>{p.glory}</b>
            </li>
          );
        })}
      </ol>
      {props.standing}
      <StatsPanel view={view} />
      <footer>
        <button class="btn ghost" onClick={props.onMenu}>Main menu</button>
        <button class="btn" onClick={props.onClose}>Look at the island</button>
        {props.onAgain && <button class="btn primary" onClick={props.onAgain}>Play again</button>}
      </footer>
    </Modal>
  );
}

export function CostLine({ cost }: { cost: Bag }) {
  return <span class="cost">{RESOURCES.flatMap((r) => Array.from({ length: cost[r] }, () => <Chip r={r} size={11} />))}</span>;
}

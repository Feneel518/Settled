// Trading right in the dock: tap the bank's cards for what you want, tap cards in your
// hand for what you give, then send it to the bank or offer it to your rivals.
import type { JSX } from 'preact';
import { harborRate } from '../../engine/queries.ts';
import { RESOURCES, type Bag, type GameView, type Resource } from '../../engine/types.ts';
import { RESOURCE_ART } from '../art.ts';
import { RESOURCE_INFO } from '../theme.ts';
import { UI_ICON } from '../sprites.ts';
import { total } from '../../engine/bag.ts';
import type { Action } from '../../engine/types.ts';

type Act = (a: Action) => void;

/** The single bank swap the two sides describe, if they describe one. */
export function bankDeal(view: GameView, give: Bag, want: Bag): { give: Resource; get: Resource; count: number } | null {
  const me = view.you!;
  const gives = RESOURCES.filter((r) => give[r] > 0);
  const gets = RESOURCES.filter((r) => want[r] > 0);
  if (gives.length !== 1 || gets.length !== 1) return null;
  const [g, w] = [gives[0]!, gets[0]!];
  if (give[g] !== harborRate(view, me, g) * want[w] || view.bank[w] < want[w]) return null;
  return { give: g, get: w, count: want[w] };
}

function Pile({ r, n, onTap, label }: { r: Resource; n: number; onTap: () => void; label: string }) {
  return (
    <button type="button" class={`tcard${n > 1 ? ' many' : ''}${n > 2 ? ' lots' : ''}`} style={{ '--art': `url("${RESOURCE_ART[r]}")` } as JSX.CSSProperties} onClick={onTap} aria-label={label}>
      <img src={RESOURCE_ART[r]} alt="" />
      <b>{n}</b>
    </button>
  );
}

export function TradeBar(props: { view: GameView; give: Bag; want: Bag; setGive: (b: Bag) => void; setWant: (b: Bag) => void; act: Act; onClose: () => void }) {
  const { view, give, want } = props;
  const me = view.you!;
  const deal = bankDeal(view, give, want);
  const canOffer = total(give) > 0 && total(want) > 0;
  const only = RESOURCES.filter((r) => give[r] > 0);
  const hint = only.length === 1 ? `Bank takes ${harborRate(view, me, only[0]!)} ${RESOURCE_INFO[only[0]!].label.toLowerCase()} for 1` : '';
  const take = (r: Resource) => props.setWant({ ...want, [r]: want[r] + 1 });
  const drop = (bag: Bag, set: (b: Bag) => void, r: Resource) => set({ ...bag, [r]: bag[r] - 1 });
  return (
    <section class="tradebar" aria-label="Trade">
      <div class="trows">
        <div class="trow bankrow" aria-label="Bank: tap a card to ask for it">
          {RESOURCES.map((r) => (
            <button type="button" class="tcard" disabled={give[r] > 0 || view.bank[r] === 0} onClick={() => take(r)} aria-label={`Ask for ${RESOURCE_INFO[r].label}`}>
              <img src={RESOURCE_ART[r]} alt="" />
              <i>{harborRate(view, me, r)}:1</i>
            </button>
          ))}
          <img class="trow-icon" src={UI_ICON.bank} alt="" />
        </div>
        <div class="trow get" aria-label="You get">
          <span class="arrow" aria-hidden="true">▼</span>
          {RESOURCES.filter((r) => want[r]).map((r) => <Pile r={r} n={want[r]} onTap={() => drop(want, props.setWant, r)} label={`Remove one ${RESOURCE_INFO[r].label} from what you get`} />)}
          {!total(want) && <em>Tap the bank's cards for what you want</em>}
        </div>
        <div class="trow give" aria-label="You give">
          <span class="arrow" aria-hidden="true">▲</span>
          {RESOURCES.filter((r) => give[r]).map((r) => <Pile r={r} n={give[r]} onTap={() => drop(give, props.setGive, r)} label={`Take back one ${RESOURCE_INFO[r].label}`} />)}
          {!total(give) && <em>Tap cards in your hand to give them</em>}
          {hint && <small>{hint}</small>}
        </div>
      </div>
      <div class="tbuttons">
        <button type="button" class="tbtn tbank" disabled={!deal} title="Trade with the bank" aria-label="Trade with the bank" onClick={() => { props.act({ type: 'bankTrade', ...deal! }); props.onClose(); }}>
          <img src={UI_ICON.bank} alt="" />
        </button>
        <button type="button" class="tbtn toffer" disabled={!canOffer} title="Offer to everyone" aria-label="Offer to everyone" onClick={() => { props.act({ type: 'offerTrade', give, want }); props.onClose(); }}>
          <img src={UI_ICON.friends} alt="" />
        </button>
        <button type="button" class="tbtn tclose" title="Close trading" aria-label="Close trading" onClick={props.onClose}>
          <img src={UI_ICON.close} alt="" />
        </button>
      </div>
    </section>
  );
}

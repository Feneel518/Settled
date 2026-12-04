// Signing in, the leaderboard, player profiles and the list of open rooms.
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Config, Leaderboard, MatchSummary, Me, OpenRoom, Period, Profile, Ranked } from '../../shared/api.ts';
import { MAX_NAME } from '../../shared/protocol.ts';
import { api, signIn, signOut } from '../api.ts';
import { Icon, Modal, Segmented, Toggle } from './common.tsx';

export function ordinal(n: number): string {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${tail}`;
}

export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
const many = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A face for a player: their photo, or their initial on their banner colour or a colour of their own. */
export function Avatar({ name, photo, big, banner }: { name: string; photo: string | null; big?: boolean; banner?: string }) {
  const [broken, setBroken] = useState(false);
  const hue = [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 360;
  return (
    <span class={`portrait${big ? ' big' : ''}${banner ? ' banner' : ''}`} style={{ background: banner ?? `hsl(${hue} 75% 40%)`, '--ring': banner } as JSX.CSSProperties} aria-hidden="true">
      {photo && !broken ? <img src={photo} alt="" referrerpolicy="no-referrer" onError={() => setBroken(true)} /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function SignInButton({ room, before, onError, label = 'Sign in with Google' }: { room?: string; before?: () => void; onError: (m: string) => void; label?: string }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      before?.();
      await signIn(room);
    } catch (error) {
      onError((error as Error).message);
      setBusy(false);
    }
  };
  return (
    <button class="btn signin" disabled={busy} onClick={go}>
      <Icon name="person" size={18} />{busy ? 'Opening Google…' : label}
    </button>
  );
}

export function AccountArea({ config, onProfile, onError }: { config: Config; onProfile: (id: string) => void; onError: (m: string) => void }) {
  const me = config.me;
  if (!config.accounts) return null;
  if (!me) {
    return (
      <div class="account out">
        <SignInButton onError={onError} />
        <small>Sign in to climb the leaderboard.</small>
      </div>
    );
  }
  return (
    <button class="account in" onClick={() => onProfile(me.id)}>
      <Avatar name={me.name} photo={me.showPhoto ? me.photo : null} />
      <span><b>{me.name}</b><small>Rating {me.rating}, {many(me.games, 'game')}</small></span>
      <Icon name="right" size={16} />
    </button>
  );
}

/** Fetches something, and fetches it again when asked or when `key` changes. */
function useLoad<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: string }>({ path });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let current = true;
    api<T>(path).then(
      (data) => current && setState({ path, data }),
      (error: Error) => current && setState({ path, error: error.message }),
    );
    return () => {
      current = false;
    };
  }, [path, again]);
  const fresh = state.path === path ? state : { path };
  return { ...fresh, reload: () => setAgain((n) => n + 1) };
}

function Waiting({ error, retry }: { error?: string; retry: () => void }) {
  if (!error) return <p class="note">Loading…</p>;
  return (
    <div class="trouble">
      <p class="note">{error}</p>
      <button class="btn small" onClick={retry}>Try again</button>
    </div>
  );
}

function Line({ player, period, mine, onPlayer }: { player: Ranked; period: Period; mine: boolean; onPlayer: (id: string) => void }) {
  return (
    <li>
      <button class={`rank${mine ? ' mine' : ''}`} onClick={() => onPlayer(player.id)}>
        <b class={`place p${player.place}`}>{player.place}</b>
        <Avatar name={player.name} photo={player.photo} />
        <span class="name">{player.name}{mine && ' (you)'}<small>{many(player.wins, 'win')} in {many(player.games, 'game')}</small></span>
        <span class="score">{period === 'week' ? <><b>{signed(player.gain)}</b><small>this week</small></> : <><b>{player.rating}</b><small>rating</small></>}</span>
      </button>
    </li>
  );
}

export function LeaderboardScreen(props: { me: Me | null; accounts: boolean; onBack: () => void; onPlayer: (id: string) => void; onError: (m: string) => void }) {
  const [period, setPeriod] = useState<Period>('all');
  const board = useLoad<Leaderboard>(`leaderboard?period=${period}`);
  const data = board.data;
  const listed = data?.players.some((p) => p.id === data.me?.id);
  return (
    <main class="menu panel setup wide">
      <button class="back" onClick={props.onBack}><Icon name="left" size={16} />Back</button>
      <h2>Leaderboard</h2>
      <Segmented label="Period" value={period} onChange={setPeriod} options={[{ value: 'all', label: 'All time' }, { value: 'week', label: 'This week' }]} />
      {!data ? <Waiting error={board.error} retry={board.reload} /> : !data.players.length ? (
        <p class="empty">{period === 'week' ? 'No games recorded this week.' : 'No games recorded yet.'} Sign in, play an online game to the end, and the top spot is yours.</p>
      ) : (
        <ol class="ranks">
          {data.players.map((p) => <Line key={p.id} player={p} period={period} mine={p.id === data.me?.id} onPlayer={props.onPlayer} />)}
          {data.me && !listed && <><li class="gap" aria-hidden="true">⋯</li><Line player={data.me} period={period} mine onPlayer={props.onPlayer} /></>}
        </ol>
      )}
      <p class="note">Ratings start at 1000. Beating stronger players earns more, and walking out of a game counts as last place. Online games count for players who are signed in when they start.</p>
      {props.accounts && !props.me && <SignInButton onError={props.onError} />}
    </main>
  );
}

function Game({ match, of }: { match: MatchSummary; of: string }) {
  const own = match.players.find((p) => p.user === of);
  if (!own) return null;
  const change = own.ratingAfter !== null && own.ratingBefore !== null ? own.ratingAfter - own.ratingBefore : null;
  const title = own.forfeit ? 'Walked out' : match.abandoned ? 'Abandoned' : own.place === 1 ? 'Won' : `Finished ${ordinal(own.place)}`;
  const others = match.players.filter((p) => p !== own).map((p) => `${p.name} ${p.glory}`).join(', ');
  return (
    <li class={`match${own.place === 1 && !own.forfeit && !match.abandoned ? ' won' : ''}`}>
      <span class="name">
        <b>{title}, {own.glory} of {match.target} glory</b>
        <small>{new Date(match.endedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} against {others}</small>
      </span>
      {change !== null && <span class={`change ${change < 0 ? 'down' : 'up'}`}>{signed(change)}</span>}
    </li>
  );
}

export function ProfileScreen(props: { id: string; me: Me | null; onBack: () => void; onChanged: (me: Me | null) => void; onError: (m: string) => void }) {
  const profile = useLoad<Profile>(`players/${encodeURIComponent(props.id)}`);
  const mine = props.me?.id === props.id;
  const [name, setName] = useState(props.me?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const p = profile.data;

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      props.onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const change = (body: { name?: string; showPhoto?: boolean }) =>
    attempt(async () => {
      const { me } = await api<{ me: Me }>('me', { method: 'PATCH', body });
      setName(me.name);
      props.onChanged(me);
      profile.reload();
    });

  const stats: [string, ComponentChildren][] = p ? [
    ['Rating', p.rating],
    ['Games', p.games],
    ['Wins', p.wins],
    ['Win rate', p.games ? `${Math.round((p.wins / p.games) * 100)}%` : '–'],
    ['Average glory', p.games ? p.averageGlory : '–'],
    ['Longest Road', p.longestRoads],
    ['Largest Army', p.largestArmies],
    ['Walked out', p.forfeits],
  ] : [];

  return (
    <>
      <main class="menu panel setup wide">
        <button class="back" onClick={props.onBack}><Icon name="left" size={16} />Back</button>
        {!p ? <Waiting error={profile.error} retry={profile.reload} /> : (
          <>
            <header class="who-is">
              <Avatar name={p.name} photo={p.photo} big />
              <div>
                <h2>{p.name}</h2>
                <p class="note">{p.place ? `${ordinal(p.place)} on the leaderboard` : 'Not ranked yet'}, joined {new Date(p.joined).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p>
              </div>
            </header>
            <dl class="figures">{stats.map(([label, value]) => <div><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            <h3>Recent games</h3>
            {p.matches.length ? <ul class="matches">{p.matches.map((m) => <Game key={m.id} match={m} of={p.id} />)}</ul> : <p class="note">No finished games yet.</p>}
          </>
        )}
        {mine && (
          <>
            <h3>Your account</h3>
            <form class="join" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void change({ name }); }}>
              <input aria-label="Display name" maxLength={MAX_NAME} value={name} onInput={(e) => setName(e.currentTarget.value)} />
              <button class="btn" type="submit" disabled={busy || !name.trim() || name.trim() === props.me!.name}>Save name</button>
            </form>
            <Toggle id="photo" disabled={busy} label="Show my Google photo" hint="Other players see it next to your name." checked={props.me!.showPhoto} onChange={(showPhoto) => void change({ showPhoto })} />
            <p class="note">Signed in as {props.me!.email}. <a href="/privacy" target="_blank" rel="noopener">What Settled stores about you</a></p>
            <div class="row">
              <button class="btn" disabled={busy} onClick={() => void attempt(async () => { await signOut(); props.onChanged(null); props.onBack(); })}>Sign out</button>
              <button class="btn ghost danger" disabled={busy} onClick={() => setDeleting(true)}>Delete my account</button>
            </div>
          </>
        )}
      </main>
      {/* Outside the menu, so the veil covers the whole screen. */}
      {deleting && (
        <Modal title="Delete your account?" onClose={() => setDeleting(false)}>
          <p>Your profile, rating and sign-in are removed for good. Games you played stay in other players' histories under "Former player".</p>
          <footer>
            <button class="btn ghost" onClick={() => setDeleting(false)}>Keep my account</button>
            <button class="btn danger-fill" disabled={busy} onClick={() => void attempt(async () => { await api('me', { method: 'DELETE' }); setDeleting(false); props.onChanged(null); props.onBack(); })}>Delete for good</button>
          </footer>
        </Modal>
      )}
    </>
  );
}

export function OpenRooms({ onJoin }: { onJoin: (code: string) => void }) {
  const [rooms, setRooms] = useState<OpenRoom[] | null>(null);
  useEffect(() => {
    let current = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      api<{ rooms: OpenRoom[] }>('rooms').then(
        (answer) => current && setRooms(answer.rooms),
        () => current && setRooms((r) => r ?? []),
      );
    };
    load();
    const timer = setInterval(load, 6000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, []);
  if (!rooms) return <p class="note">Looking for open rooms…</p>;
  if (!rooms.length) return <p class="note">No open rooms right now. Quick play will start one.</p>;
  return (
    <ul class="open-rooms">
      {rooms.map((r) => (
        <li key={r.code}>
          <span class="name"><b>{r.host}'s room</b><small>{many(r.people, 'player')}{r.bots ? `, ${many(r.bots, 'computer')}` : ''}, to {r.targetGlory} glory{r.turnSeconds ? `, ${r.turnSeconds}s turns` : ''}</small></span>
          <button class="btn small green" onClick={() => onJoin(r.code)}>Join</button>
        </li>
      ))}
    </ul>
  );
}

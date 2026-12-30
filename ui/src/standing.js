/** Where a title in your library can stand, in the order they are listed. */
export const STATUSES = ['now', 'again', 'plan', 'hold', 'done', 'drop']
export const NAMES = {
  anime: { now: 'Watching', again: 'Rewatching', plan: 'Plan to watch', hold: 'On hold', done: 'Completed', drop: 'Dropped' },
  manga: { now: 'Reading', again: 'Rereading', plan: 'Plan to read', hold: 'On hold', done: 'Completed', drop: 'Dropped' },
}
/** The status you chose or, until you choose one, what your progress suggests. Starting something planned moves it on. */
export const standing = (x) => {
  const own = x.status?.s
  if (own && !(own === 'plan' && x.lastAt > x.status.at)) return own
  return own ? 'now' : x.total > 0 && x.left === 0 ? 'done' : x.lastAt > 0 || x.left < x.total ? 'now' : 'plan'
}
/** Titles you've finished with don't nag about what's left. */
export const settled = (x) => ['done', 'drop'].includes(standing(x))

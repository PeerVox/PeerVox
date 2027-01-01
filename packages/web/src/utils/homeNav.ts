/**
 * Which item of the DM sidebar's home block is selected.
 *
 * One function for all three items, because the selection is one fact: two
 * inline conditions per item is how a third page ends up with two items
 * selected at once. The space rail's `@me` item reads it too, to stay active
 * on `/peervox`.
 *
 * `/explore` and `/peervox` are pages in the main area and win over a
 * lingering channel id. Anywhere else the Friends view is what shows when no
 * channel is open, and with a channel open none of the three is selected.
 */

type HomeNavItem = 'friends' | 'explore' | 'peervox';

export function activeHomeNavItem(pathname: string, currentChannelId: string | null): HomeNavItem | null {
  if (pathname === '/explore') return 'explore';
  if (pathname === '/peervox') return 'peervox';
  if (currentChannelId === null) return 'friends';
  return null;
}

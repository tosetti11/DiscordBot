// Every member sees the whole server's open tickets (Home's Whole server tab), but only what they could already read in
// Discord: another member's open bet is kept when the viewer can see the channel it was posted in, or its Community Slips copy.

/** bets: rows from the bets table. canSee(channelId) is true when the viewer can read that channel. */
function visibleOpenBets(bets, viewerId, canSee) {
  return bets.filter(b => b.status === 'open'
    && (b.discord_id === viewerId || canSee(b.channel_id) || (!!b.mirror_message_id && canSee(b.mirror_channel_id))));
}

module.exports = { visibleOpenBets };

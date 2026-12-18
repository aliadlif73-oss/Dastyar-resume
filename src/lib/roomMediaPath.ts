export type RoomMediaPath = 'direct' | 'relay' | 'unknown';

type SelectedStats = {
  id: string;
  type: string;
  selectedCandidatePairId?: string;
  localCandidateId?: string;
  remoteCandidateId?: string;
  candidateType?: string;
};

/** Read candidate types only. Never return addresses, IDs, ICE config, or raw stats. */
export function selectedRoomMediaPath(stats: Pick<RTCStatsReport, 'forEach' | 'get'>): RoomMediaPath {
  const transports: SelectedStats[] = [];
  stats.forEach((row: SelectedStats) => {
    if (row.type === 'transport') transports.push(row);
  });

  if (!transports.length) return 'unknown';
  let unresolved = false;
  for (const transport of transports) {
    const pair = transport.selectedCandidatePairId ? stats.get(transport.selectedCandidatePairId) as SelectedStats | undefined : undefined;
    const local = pair?.localCandidateId ? (stats.get(pair.localCandidateId) as SelectedStats | undefined)?.candidateType : undefined;
    const remote = pair?.remoteCandidateId ? (stats.get(pair.remoteCandidateId) as SelectedStats | undefined)?.candidateType : undefined;
    if (local === 'relay' || remote === 'relay') return 'relay';
    if (!local || !remote || ![local, remote].every((type) => ['host', 'srflx', 'prflx'].includes(type))) unresolved = true;
  }
  return unresolved ? 'unknown' : 'direct';
}

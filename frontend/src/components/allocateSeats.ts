export function allocateSeats(stops: {name:string;waiting:number;urgent:boolean}[], buses:number) {
  const rows=stops.map(stop=>({...stop,board:0,left:stop.waiting}));
  let seats=buses*60;
  // Reserve seats for overdue stops, keeping travel order within each group.
  for(const urgent of [true,false]){
    for(const row of rows){
      if(row.urgent!==urgent)continue;
      row.board=Math.min(row.waiting,seats);
      row.left=row.waiting-row.board;
      seats-=row.board;
    }
  }
  return rows;
}

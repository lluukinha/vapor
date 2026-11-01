import { groupSeries } from '../../utils/group-series';
import { IChannel } from '../../models/channel.model';
describe('series grouping', () => {
  const ep=(show:string,season:number,id:number,extra={})=>({show,season,id,logo:'',isHidden:false,...extra} as IChannel);
  it('preserves episode membership and logo fallback without mutating input',()=>{
    const rows=[ep('Zulu',1,1),ep('Alpha',2,2),ep('Zulu',1,3,{logo:'poster'}),ep('Zulu',2,4),ep('Hidden',1,5,{isHidden:true})];
    const shows=groupSeries(rows);
    expect(shows.map(s=>s.name)).toEqual(['Alpha','Zulu']);
    expect(shows[1].logo).toBe('poster');
    expect(shows[1].seasons.map(s=>s.episodes.map(e=>e.id))).toEqual([[1,3],[4]]);
    expect(groupSeries(rows,true)).toHaveLength(3);
    expect(rows[0].logo).toBe('');
  });
  it('retains all shows in a large placeholder catalogue',()=>{
    const shows=groupSeries(Array.from({length:20000},(_,i)=>ep(`Show ${i}`,0,i)));
    expect(shows).toHaveLength(20000);
    expect(new Set(shows.flatMap(s=>s.seasons.flatMap(t=>t.episodes.map(e=>e.id)))).size).toBe(20000);
  });
});

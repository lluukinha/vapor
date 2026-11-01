import { PagedCatalogue } from '../../utils/paged-catalogue';
import { IChannel } from '../../models/channel.model';
describe('paged movie catalogue',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it('requests bounded pages only as the viewport advances',async()=>{
    const getChannelPage=vi.fn().mockImplementation(async (_id,_type,_cat,_filter,_hidden,offset)=>({items:Array.from({length:150},(_,i)=>({id:offset+i})),hasMore:offset===0}));
    vi.stubGlobal('electronAPI',{getChannelPage});
    const catalogue=new PagedCatalogue();let items:IChannel[]=[];
    const sub=catalogue.open(1,'vod','Movies','',false).subscribe(value=>items=value);
    await vi.waitFor(()=>expect(items).toHaveLength(150));
    expect(getChannelPage).toHaveBeenCalledTimes(1);
    catalogue.ensureIndex(149);
    await vi.waitFor(()=>expect(items).toHaveLength(300));
    expect(items[150].id).toBe(150);
    catalogue.ensureIndex(1000);expect(getChannelPage).toHaveBeenCalledTimes(2);sub.unsubscribe();
  });
  it('ignores late results from a page that has been left',async()=>{
    let finish!:(value:any)=>void;
    const getChannelPage=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>finish=resolve)).mockResolvedValue({items:[{id:2}],hasMore:false});
    vi.stubGlobal('electronAPI',{getChannelPage});
    const catalogue=new PagedCatalogue();const old=vi.fn();
    const sub=catalogue.open(1,'vod','Old','',false).subscribe(old);sub.unsubscribe();
    const current=vi.fn();const next=catalogue.open(1,'vod','New','',false).subscribe(current);
    finish({items:[{id:1}],hasMore:false});
    await vi.waitFor(()=>expect(current).toHaveBeenCalledWith([{id:2}]));
    expect(old.mock.calls).toEqual([[[]]]);next.unsubscribe();
  });
});

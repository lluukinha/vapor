import { Component, ViewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { VirtualGridComponent } from './virtual-grid';

@Component({
  imports: [VirtualGridComponent],
  template: `<app-virtual-grid [items]="items" [columns]="5" [itemHeight]="100">
    <ng-template let-item><span class="card">{{ item.id }}</span></ng-template>
  </app-virtual-grid>`,
})
class GridHost {
  @ViewChild(VirtualGridComponent) grid!: VirtualGridComponent;
  items = Array.from({length:20000},(_,id)=>({id}));
}

describe('virtual catalogue viewport',()=>{
  it('bounds DOM size and scrolls a controller selection independently of recycled elements',async()=>{
    const fixture=TestBed.createComponent(GridHost);
    fixture.detectChanges();
    const grid=fixture.componentInstance.grid;
    const viewport=grid.viewport!;
    const element=viewport.elementRef.nativeElement;
    Object.defineProperty(element,'clientHeight',{value:400});
    Object.defineProperty(element,'clientWidth',{value:1000});
    viewport.checkViewportSize();
    await vi.waitFor(()=>{
      fixture.detectChanges();
      const cards=fixture.nativeElement.querySelectorAll('.card');
      expect(cards.length).toBeGreaterThan(0);
      expect(cards.length).toBeLessThan(100);
    });
    const scroll=vi.spyOn(viewport,'scrollToOffset').mockImplementation(()=>{});
    grid.scrollToItem(5000);
    expect(scroll).toHaveBeenCalledWith(99700);
    fixture.destroy();
  });
});

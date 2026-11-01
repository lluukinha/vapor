import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ContentChild, ElementRef, EventEmitter, inject, Input, OnChanges, OnDestroy, Output, TemplateRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';

/** Virtualize whole poster rows so controller indices stay independent of recycled DOM. */
@Component({
  selector: 'app-virtual-grid',
  standalone: true,
  imports: [CommonModule, ScrollingModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display:block; min-height:0; flex:1; }
    cdk-virtual-scroll-viewport { height:100%; width:100%; }
    .virtual-row { display:grid; gap:16px; align-content:start; }
  `],
  template: `
    <cdk-virtual-scroll-viewport [itemSize]="rowHeight" [minBufferPx]="rowHeight" [maxBufferPx]="rowHeight * 3"
      (scrolledIndexChange)="rangeChanged.emit($event * columns)">
      <div *cdkVirtualFor="let row of rows; let rowIndex = index; trackBy: trackRow"
        class="virtual-row" [style.height.px]="rowHeight" [style.grid-template-columns]="'repeat(' + columns + ', minmax(0, 1fr))'">
        @for (item of row; track item.id ?? item.name ?? $index) {
          <ng-container *ngTemplateOutlet="itemTemplate; context: { $implicit: item, index: rowIndex * columns + $index }" />
        }
      </div>
    </cdk-virtual-scroll-viewport>
  `,
})
export class VirtualGridComponent implements OnChanges, AfterViewInit, OnDestroy {
  @Input() items: readonly any[] | null = [];
  @Input() columns = 5;
  @Input() itemHeight = 0;
  @Output() rangeChanged = new EventEmitter<number>();
  @ContentChild(TemplateRef) itemTemplate!: TemplateRef<any>;
  @ViewChild(CdkVirtualScrollViewport) viewport?: CdkVirtualScrollViewport;
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly cdr = inject(ChangeDetectorRef);
  private resize?: ResizeObserver;
  rows: any[][] = [];
  rowHeight = 240;
  trackRow = (_index: number, row: any[]) => row[0]?.id ?? row[0]?.name;

  ngOnChanges(): void {
    this.rows = [];
    const items = this.items ?? [];
    for (let i = 0; i < items.length; i += this.columns) this.rows.push(items.slice(i, i + this.columns));
  }

  ngAfterViewInit(): void {
    const measure = () => {
      const width = this.host.nativeElement.clientWidth;
      this.rowHeight = this.itemHeight || Math.max(80, (width - (this.columns - 1) * 16) / this.columns * 1.5 + 16);
      this.cdr.markForCheck();
      this.viewport?.checkViewportSize();
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      this.resize = new ResizeObserver(measure);
      this.resize.observe(this.host.nativeElement);
    }
  }

  scrollToItem(index: number): void {
    const viewport = this.viewport;
    if (!viewport || index < 0) return;
    const top = Math.floor(index / this.columns) * this.rowHeight;
    const offset = viewport.measureScrollOffset();
    if (top < offset) viewport.scrollToOffset(top);
    else if (top + this.rowHeight > offset + viewport.getViewportSize()) {
      viewport.scrollToOffset(top + this.rowHeight - viewport.getViewportSize());
    }
  }

  ngOnDestroy(): void { this.resize?.disconnect(); }
}

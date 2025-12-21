import { ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChild, ViewChildren } from '@angular/core';
import { ElectronService } from '../../services/electron.service';
import { BehaviorSubject, debounceTime, distinctUntilChanged, filter, firstValueFrom, map, shareReplay, Subject, switchMap, takeUntil, tap, withLatestFrom } from 'rxjs';
import { ChannelCategory, IChannel } from '../../models/channel.model';
import { CommonModule } from '@angular/common';
import { PlayerComponent } from '../../components/player/player';
import { Router } from '@angular/router';
import { GamepadService } from '../../services/gamepad.service';
import { FormsModule } from '@angular/forms';
import { SearchInputComponent } from '../../components/search-input/search-input';
import { VodPlayerComponent } from '../../components/vod-player/vod-player';

@Component({
  standalone: true,
  selector: 'app-vod',
  imports: [CommonModule, FormsModule, SearchInputComponent, VodPlayerComponent],
  templateUrl: './vod.html',
  styleUrl: './vod.scss',
})
export class VodComponent implements OnInit, OnDestroy {
  @ViewChildren('categoryItem') categoryItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('channelItem') channelItems!: QueryList<ElementRef<HTMLElement>>;

  private _electron = inject(ElectronService);
  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);

  private readonly _destroy$ = new Subject<void>();
  private readonly _filter$ = new BehaviorSubject<string>('');

  public isShowingSearchBar$ = new BehaviorSubject<boolean>(false);
  public isShowingPlayer$ = new BehaviorSubject<boolean>(false);

  public activeCategoryIndex: number = 0;
  public activeChannelIndex: number = 0;
  public activeSection: 'category' | 'channels' | 'vod' = 'category';
  public selectedCategory: ChannelCategory | null = null;
  public selectedChannel: IChannel | null = null;
  public filter$ = this._filter$
    .asObservable()
    .pipe(
      distinctUntilChanged(),
      shareReplay(1)
    );
  public hasFilter$ = this.filter$.pipe(map(f => !!f.trim().length));

  public filteredCategories$ = this._electron.vodCategories$
    .pipe(
      switchMap(categories => this.filter$
        .pipe(
          map(f => {
            const filteredCategories: ChannelCategory[] = [];

            categories.forEach(c => {
              const movies = c.channels.filter(c => c.name.toLocaleLowerCase().search(f.toLocaleLowerCase()) > -1);
              if (movies.length > 0) {
                filteredCategories.push({ name: c.name, channels: movies });
              }
            })

            return filteredCategories;
          })
        )
      ),
      shareReplay(1)
    );

  ngOnInit() {
    this._gamepad.buttonPressed$
      .pipe(
        withLatestFrom(this.isShowingSearchBar$, this.isShowingPlayer$),
        filter(([_, isShowingSearchBar, isShowingPlayer]) => !isShowingSearchBar && !isShowingPlayer),
        takeUntil(this._destroy$)
      )
      .subscribe(async ([button]) => {
        if (button === null) return;
        const categories = await firstValueFrom(this.filteredCategories$);

        switch (button) {
          case 'tertiary':
            this.isShowingSearchBar$.next(true);
          break;
          case 'left':
            if (this.activeSection === 'channels') {
              this.activeSection = 'category';
            }
            else if (this.activeSection === 'vod') {
              this.activeSection = 'channels';
            }
          break;
          case 'right':
            if (this.activeSection === 'category' && !!this.selectedCategory) {
              this.activeSection = 'channels';
            }
            else if (this.activeSection === 'channels' && !!this.selectedChannel) {
              this.activeSection = 'vod';
            }
          break;
          case 'down': {
            if (this.activeSection === 'category') {
              if (this.activeCategoryIndex < (categories.length - 1)) {
                this.activeCategoryIndex += 1;
              } else {
                this.activeCategoryIndex = 0;
              }
              this.scrollCategoryIntoView();
            }

            else if (this.activeSection === 'channels') {
              this.updateChannelIndex(true);
            }
          }
          break;
          case 'up': {
            if (this.activeSection === 'category') {
              if (this.activeCategoryIndex > 0) {
                this.activeCategoryIndex -= 1;
              } else {
                this.activeCategoryIndex = categories.length - 1;
              }
              this.scrollCategoryIntoView();
            }

            else if (this.activeSection === 'channels') {
              this.updateChannelIndex(false);
              this.scrollChannelIntoView();
            }
          }
          break;
          case 'confirm': {
            if (this.activeSection === 'category' && this.activeCategoryIndex !== null) {
              this.selectCategory(categories[this.activeCategoryIndex]);
            }
            else if (this.activeSection === 'channels' && this.activeChannelIndex !== null) {
              const selectedChannelFromIndex = this.selectedCategory!.channels[this.activeChannelIndex];
              this.selectChannel(selectedChannelFromIndex!);
            }
            else if (this.activeSection === 'vod' && this.selectedChannel) {
              this.isShowingPlayer$.next(true);
            }
          }
          break;
          case 'cancel': {
            if (this.activeSection === 'vod') {
              this.activeSection = 'channels';
            }
            else if (this.activeSection === 'channels') {
              this.activeSection = 'category';
            }
            else if (this.activeSection === 'category') {
              this.goHome();
            }
          }
          break;
        }

        this._cdr.detectChanges();
      });
  }

  async updateFilter(newFilter: string | Event) {
    if (!(typeof newFilter === 'string')) return;

    this._filter$.next(newFilter);
    this.resetIndexes();
    const categories = await firstValueFrom(this.filteredCategories$);
    if (categories.length) this.selectCategory(categories[0]);
    this.isShowingSearchBar$.next(false);
  }

  selectCategory(category: ChannelCategory, index?: number) {
    if (index !== undefined) this.activeCategoryIndex = index;
    this.selectedCategory = category;
    this.activeChannelIndex = 0;
    this.activeSection = 'channels';
    this.scrollChannelIntoView();
  }

  selectChannel(channel: IChannel, index?: number) {
    if (index !== undefined) this.activeChannelIndex = index;
    this.selectedChannel = channel;
    this.activeSection = 'vod';
  }

  goHome() {
    this._router.navigateByUrl('home');
  }

  onCategoryHover(index: number) {
    if (this.activeSection !== 'category') return;
    this.activeCategoryIndex = index;
  }

  onChannelHover(index: number) {
    if (this.activeSection !== 'channels') return;
    this.activeChannelIndex = index;
  }

  private resetIndexes() {
    this.activeCategoryIndex = 0;
    this.activeChannelIndex = 0;
    this.selectedCategory = null;
    this.selectedChannel = null;
    this.activeSection = 'category';
    this.scrollCategoryIntoView();
  }

  private scrollCategoryIntoView() {
    const el = this.categoryItems?.get(this.activeCategoryIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollChannelIntoView() {
    const el = this.channelItems?.get(this.activeChannelIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private updateChannelIndex(isPositive: boolean) {
    if (!isPositive) {
      if (this.activeChannelIndex > 0) {
        this.activeChannelIndex -= 1;
      } else {
        this.activeChannelIndex = this.selectedCategory!.channels.length - 1;
      }
    } else {
      if (this.activeChannelIndex < (this.selectedCategory!.channels.length - 1)) {
        this.activeChannelIndex += 1;
      } else {
        this.activeChannelIndex = 0;
      }
    }
    this.scrollChannelIntoView();
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}

import { ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChildren } from '@angular/core';
import { BehaviorSubject, combineLatest, distinctUntilChanged, filter, firstValueFrom, from, map, Observable, of, ReplaySubject, shareReplay, skip, Subject, switchMap, takeUntil, withLatestFrom } from 'rxjs';
import { ChannelCategory, IChannel, MediaTypeEnum } from '../../models/channel.model';
import { buildCategoryDisplayItems, CategoryDisplayItem, stripGroupPrefix } from '../../utils/category-group';
import { CommonModule } from '@angular/common';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Router } from '@angular/router';
import { GamepadService } from '../../services/gamepad.service';
import { VodPlayerComponent } from '../../components/vod-player/vod-player';
import { SystemService } from '../../services/system.service';
import { DialogService } from '../../services/dialog.service';

@Component({
  standalone: true,
  selector: 'app-vod',
  imports: [CommonModule, VodPlayerComponent, TranslocoModule],
  templateUrl: './vod.html',
  styleUrl: './vod.scss',
})
export class VodComponent implements OnInit, OnDestroy {
  @ViewChildren('categoryItem') categoryItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('channelItem') channelItems!: QueryList<ElementRef<HTMLElement>>;

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);
  private _system = inject(SystemService);
  private _dialogService = inject(DialogService);
  private _transloco = inject(TranslocoService);

  private _loadData$ = new ReplaySubject<void>(1);
  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);
  private readonly _filter$ = new BehaviorSubject<string>('');

  private _unlockedChannelIds = new Set<number>();
  private _unlockedCategoryNames = new Set<string>();
  private _latestCategories: ChannelCategory[] = [];
  private _latestChannels: IChannel[] = [];
  public _displayItems: CategoryDisplayItem<ChannelCategory>[] = [];
  private _expandedGroups = new Set<string>();
  public stripGroupPrefix = stripGroupPrefix;

  public Math = Math;
  public systemConfig = {
    isShowingHiddenChannels: false,
    isSessionUnlockedAll: false,
  };

  public isShowingPlayer$ = new BehaviorSubject<boolean>(false);
  public currentPlayerTime = 0;

  public systemName$ = this._system.systemName$;
  public activeCategoryIndex: number = 0;
  public activeChannelIndex: number = 0;
  public activeSection: 'category' | 'channels' = 'category';
  public selectedChannel: IChannel | null = null;

  public filter$ = this._filter$
    .asObservable()
    .pipe(
      distinctUntilChanged(),
      shareReplay(1)
    );
  public hasFilter$ = this.filter$.pipe(map(f => !!f.trim().length));

  public selectedCategory$ = new BehaviorSubject<string | null>(null);

  public readonly CONTINUE_WATCHING = 'Continue watching';

  public filteredCategories$: Observable<ChannelCategory[]> = combineLatest([this.filter$, this._loadData$])
    .pipe(
      withLatestFrom(this._system.defaultPlaylistId$),
      switchMap(([[f], defaultPlaylistId]) => from(Promise.all([
        window.electronAPI.getCategories(defaultPlaylistId, MediaTypeEnum.VOD, f) as unknown as Promise<any[]>,
        window.electronAPI.getResumeChannels(defaultPlaylistId, MediaTypeEnum.VOD) as unknown as Promise<IChannel[]>,
      ]))),
      map(([cats, resumeChannels]) => {
        const filtered = cats
          .filter((c: any) => !c.isFullyHidden || this.systemConfig.isShowingHiddenChannels)
          .map((c: any) => ({ ...c, isFullyLocked: !!c.isFullyLocked, isFullyHidden: !!c.isFullyHidden }))
          .sort((a: any, b: any) => a.isFullyLocked - b.isFullyLocked);
        if (resumeChannels.length > 0 && !this._filter$.value.trim()) {
          return [{ name: this.CONTINUE_WATCHING, quantity: resumeChannels.length }, ...filtered] as ChannelCategory[];
        }
        return filtered as ChannelCategory[];
      }),
      shareReplay(1)
    );

  public channels$ = combineLatest([this.filter$, this.selectedCategory$, this._loadData$])
    .pipe(
      distinctUntilChanged(),
      withLatestFrom(this._system.defaultPlaylistId$),
      filter(([_, defaultPlaylistId]) => !!defaultPlaylistId),
      switchMap(([[filter, category], defaultPlaylistId]) => {
        if (!category) return of([]);
        if (category === this.CONTINUE_WATCHING) {
          return window.electronAPI.getResumeChannels(defaultPlaylistId, MediaTypeEnum.VOD) as unknown as Observable<IChannel[]>;
        }
        return window.electronAPI.getChannels(defaultPlaylistId, MediaTypeEnum.VOD, category!, filter);
      }),
      shareReplay(1)
    );

  public visibleChannels$ = this.channels$
    .pipe(
      map(channels => channels
        .filter(c => !c.isHidden || this.systemConfig.isShowingHiddenChannels)
        .sort((a, b) => a.name.localeCompare(b.name))
      ),
      shareReplay(1)
    );

  public isCategoryLocked(cat: ChannelCategory): boolean {
    return !!cat.isFullyLocked
      && !this.systemConfig.isSessionUnlockedAll
      && !this._unlockedCategoryNames.has(cat.name);
  }

  public isCategoryUnlocked(cat: ChannelCategory): boolean {
    return !!cat.isFullyLocked && (this.systemConfig.isSessionUnlockedAll || this._unlockedCategoryNames.has(cat.name));
  }

  public isChannelLocked(channel: IChannel): boolean {
    return !!channel.isBlocked
      && !this.systemConfig.isSessionUnlockedAll
      && !this._unlockedChannelIds.has(channel.id)
      && !this._unlockedCategoryNames.has(channel.category);
  }

  public isChannelUnlocked(channel: IChannel): boolean {
    return !!channel.isBlocked && (this.systemConfig.isSessionUnlockedAll || this._unlockedChannelIds.has(channel.id));
  }

  // Session-only toggles — no DB changes
  private get _pageSelectOptions() {
    const t = (k: string) => this._transloco.translate(k) as string;
    return [
      {
        name: t('options.showAllInvisibleChannels'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          this.systemConfig.isShowingHiddenChannels = true;
          this.loadData();
        }
      },
      {
        name: t('options.hideAllInvisibleChannels'),
        callback: (_channel: IChannel | null) => {
          this.systemConfig.isShowingHiddenChannels = false;
          this.loadData();
        }
      },
      {
        name: t('options.unlockAllLockedChannels'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          this.systemConfig.isSessionUnlockedAll = true;
          this._cdr.markForCheck();
        }
      },
      {
        name: t('options.clearAllProgress'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          await window.electronAPI.clearAllProgress(playlistId, MediaTypeEnum.VOD);
          this.loadData();
        }
      },
    ];
  }

  // Category-level DB operations
  private get _categoryStartOptions() {
    const t = (k: string) => this._transloco.translate(k) as string;
    return [
      {
        name: t('options.lockAll'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.VOD, categories[this.activeCategoryIndex].name, true);
          this.loadData();
        }
      },
      {
        name: t('options.unlockAll'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.VOD, categories[this.activeCategoryIndex].name, false);
          this.loadData();
        }
      },
      {
        name: t('options.makeAllInvisible'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.VOD, categories[this.activeCategoryIndex].name, true);
          this.loadData();
        }
      },
      {
        name: t('options.makeAllVisible'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.VOD, this.selectedCategory$.value!, false);
          this.loadData();
        }
      },
    ];
  }

  // Per-channel DB operations
  private get _channelStartOptions() {
    const t = (k: string) => this._transloco.translate(k) as string;
    return [
      {
        name: t('options.lock'),
        callback: (channel: IChannel | null) => { this._blockChannel(channel!, true); }
      },
      {
        name: t('options.unlock'),
        callback: async (channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          this._blockChannel(channel!, false);
        }
      },
      {
        name: t('options.makeInvisible'),
        callback: (channel: IChannel | null) => { this._hideChannel(channel!, true); }
      },
      {
        name: t('options.makeVisible'),
        callback: async (channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          this._hideChannel(channel!, false);
        }
      },
      {
        name: t('options.clearProgress'),
        callback: (channel: IChannel | null) => {
          if (!channel) return;
          channel.currentTime = 0;
          window.electronAPI.updateChannelCurrentTime(channel.id, 0);
          this._cdr.markForCheck();
        }
      },
    ];
  }

  private async _requirePin(): Promise<boolean> {
    this._canInput$.next(false);
    const result = await this._dialogService.openPin();
    this._canInput$.next(true);
    return result;
  }

  private async _blockChannel(channel: IChannel, isBlocked: boolean) {
    await window.electronAPI.blockChannel(channel.id, isBlocked);
    this.loadData();
  }

  private async _hideChannel(channel: IChannel, isHidden: boolean) {
    await window.electronAPI.hideChannel(channel.id, isHidden);
    this.loadData();
  }

  private loadData() {
    this._loadData$.next();
  }

  private async _openSearch() {
    this._canInput$.next(false);
    const result = await this._dialogService.openInput(this._filter$.value, this._transloco.translate('common.search'));
    this._canInput$.next(true);
    if (typeof result === 'string') {
      await this.updateFilter(result);
    }
  }

  ngOnInit() {
    this.loadData();

    this.filteredCategories$
      .pipe(takeUntil(this._destroy$))
      .subscribe(cats => {
        this._latestCategories = cats;
        this._rebuildDisplayItems();
      });

    this.visibleChannels$
      .pipe(takeUntil(this._destroy$))
      .subscribe(channels => this._latestChannels = channels);

    this._gamepad.buttonPressed$
      .pipe(
        withLatestFrom(this.isShowingPlayer$),
        filter(([_, isShowingPlayer]) => !isShowingPlayer),
        takeUntil(this._destroy$)
      )
      .subscribe(([button]) => {
        if (!this._canInput$.value || button === null) return;

        const channels = this._latestChannels;

        switch (button) {
          case 'tertiary':
            this._openSearch();
            break;

          case 'left':
            if (this.activeSection === 'channels') {
              if (this.activeChannelIndex % 5 === 0) {
                this.activeSection = 'category';
              } else {
                this.activeChannelIndex--;
                this.scrollChannelIntoView();
              }
            }
            break;

          case 'right':
            if (this.activeSection === 'category' && !!this.selectedCategory$.value) {
              this.activeSection = 'channels';
            } else if (this.activeSection === 'channels') {
              const notLastInRow = (this.activeChannelIndex + 1) % 5 !== 0;
              const notLast = this.activeChannelIndex < channels.length - 1;
              if (notLastInRow && notLast) {
                this.activeChannelIndex++;
                this.scrollChannelIntoView();
              }
            }
            break;

          case 'down':
            if (this.activeSection === 'category') {
              this.activeCategoryIndex = this.activeCategoryIndex < this._displayItems.length - 1
                ? this.activeCategoryIndex + 1 : 0;
              this.scrollCategoryIntoView();
            } else if (this.activeSection === 'channels') {
              if (this.activeChannelIndex + 5 < channels.length) {
                this.activeChannelIndex += 5;
                this.scrollChannelIntoView();
              }
            }
            break;

          case 'up':
            if (this.activeSection === 'category') {
              this.activeCategoryIndex = this.activeCategoryIndex > 0
                ? this.activeCategoryIndex - 1 : this._displayItems.length - 1;
              this.scrollCategoryIntoView();
            } else if (this.activeSection === 'channels') {
              if (this.activeChannelIndex >= 5) {
                this.activeChannelIndex -= 5;
                this.scrollChannelIntoView();
              }
            }
            break;

          case 'confirm':
            if (this.activeSection === 'category') {
              const item = this._displayItems[this.activeCategoryIndex];
              if (item?.isGroup) this.toggleGroup(item.groupName);
              else if (item) this.selectCategory(item.data);
            } else if (this.activeSection === 'channels') {
              this._confirmAndPlay(channels[this.activeChannelIndex]);
            }
            break;

          case 'cancel':
            if (this.activeSection === 'channels') {
              this.activeSection = 'category';
            } else {
              this.goHome();
            }
            break;

          case 'start': {
            if (this.activeSection === 'category') {
              const startItem = this._displayItems[this.activeCategoryIndex];
              if (!startItem?.isGroup) this.showMultiChoiceDialog(startItem?.data.name ?? '', null);
            } else {
              const activeChannel = channels[this.activeChannelIndex] ?? null;
              this.showMultiChoiceDialog(activeChannel?.category ?? this.selectedCategory$.value!, activeChannel);
            }
          }
          break;

          case 'select':
            this.showMultiChoiceDialog('global actions', null, true);
            break;
        }

        this._cdr.markForCheck();
      });
  }

  performChannelRightClick(channel: IChannel) {
    return this.showMultiChoiceDialog(channel.group, channel, false);
  }

  async performCategoryRightClick(categoryIndex: number) {
    const item = this._displayItems[categoryIndex];
    if (!item || item.isGroup) return;
    this.activeSection = 'category';
    this.activeCategoryIndex = categoryIndex;
    return this.showMultiChoiceDialog(item.data.name, null, false);
  }

  toggleGroup(groupName: string) {
    if (this._expandedGroups.has(groupName)) this._expandedGroups.delete(groupName);
    else this._expandedGroups.add(groupName);
    this._rebuildDisplayItems();
    this._cdr.markForCheck();
  }

  private _rebuildDisplayItems() {
    this._displayItems = buildCategoryDisplayItems(this._latestCategories, this._expandedGroups);
    this._cdr.markForCheck();
  }

  async showMultiChoiceDialog(categoryName: string, channel: IChannel | null = null, isGlobalOptions: boolean = false) {
    this._canInput$.next(false);
    let options = this.activeSection === 'channels'
      ? this._channelStartOptions
      : this._categoryStartOptions;
    if (isGlobalOptions) {
      options = this._pageSelectOptions;
    }

    const result = await this._dialogService.openMultiChoice(categoryName, channel, options);
    this._canInput$.next(true);
    if (result === null) return;

    await Promise.resolve(options[result].callback(channel));
  }

  async updateFilter(newFilter: string | Event) {
    if (!(typeof newFilter === 'string')) return;

    this._filter$.next(newFilter);
    this.resetIndexes();
    const categories = await firstValueFrom(this.filteredCategories$.pipe(skip(1)));
    const target = newFilter.trim()
      ? categories.find(c => c.name !== this.CONTINUE_WATCHING) ?? categories[0]
      : categories[0];
    if (target) this.selectCategory(target);
  }

  async selectCategory(category: ChannelCategory, index?: number) {
    if (index !== undefined) this.activeCategoryIndex = index;
    if (this.isCategoryLocked(category)) {
      if (!await this._requirePin()) return;
      this._unlockedCategoryNames.add(category.name);
    }
    this.selectedCategory$.next(category.name);
    this.activeChannelIndex = 0;
    this.activeSection = 'channels';
    this.scrollChannelIntoView();
  }

  selectChannel(channel: IChannel, index?: number) {
    if (index !== undefined) this.activeChannelIndex = index;
    this._confirmAndPlay(channel);
  }

  private async _confirmAndPlay(channel: IChannel) {
    if (!channel) return;

    if (this.isChannelLocked(channel)) {
      if (!await this._requirePin()) return;
      this._unlockedChannelIds.add(channel.id);
    }

    this._canInput$.next(false);
    const savedTime = channel.currentTime ?? 0;
    let startTime = 0;

    if (savedTime > 0) {
      const choice = await this._dialogService.openMultiChoice(channel.name, null, [
        { name: this._transloco.translate('options.resumeFrom', { time: this._formatTime(savedTime) }) as string, callback: () => {} },
        { name: this._transloco.translate('options.startFromBeginning') as string, callback: () => {} },
      ]);
      if (choice === null) { this._canInput$.next(true); return; }
      startTime = choice === 0 ? savedTime : 0;
    } else {
      const confirmed = await this._dialogService.openConfirm(this._transloco.translate('options.playConfirm', { name: channel.name }) as string);
      if (!confirmed) { this._canInput$.next(true); return; }
    }

    this._canInput$.next(true);
    this.selectedChannel = channel;
    this.currentPlayerTime = startTime;
    this.isShowingPlayer$.next(true);
    this._cdr.markForCheck();
  }

  closePlayer(currentTime: number) {
    this.isShowingPlayer$.next(false);
    if (this.selectedChannel) {
      this.selectedChannel.currentTime = Math.floor(currentTime);
      window.electronAPI.updateChannelCurrentTime(this.selectedChannel.id, currentTime);
    }
    this.loadData();
  }

  private _formatTime(seconds: number): string {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0) return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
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
    this.selectedCategory$.next(null);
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

  private _updateChannelIndex(isPositive: boolean, channels: IChannel[]) {
    if (!isPositive) {
      this.activeChannelIndex = this.activeChannelIndex > 0
        ? this.activeChannelIndex - 1 : channels.length - 1;
    } else {
      this.activeChannelIndex = this.activeChannelIndex < channels.length - 1
        ? this.activeChannelIndex + 1 : 0;
    }
    this.scrollChannelIntoView();
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}

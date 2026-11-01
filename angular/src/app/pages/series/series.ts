import { groupSeries } from '../../utils/group-series';
import { VirtualGridComponent } from '../../components/virtual-grid/virtual-grid';
import { PagedCatalogue } from '../../utils/paged-catalogue';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChildren, ViewChild } from '@angular/core';
import { BehaviorSubject, combineLatest, distinctUntilChanged, filter, firstValueFrom, from, map, Observable, of, ReplaySubject, shareReplay, skip, Subject, switchMap, takeUntil, withLatestFrom } from 'rxjs';
import { IChannel, ISeriesSeason, ISeriesShow, MediaTypeEnum, SeriesCategory } from '../../models/channel.model';
import { buildCategoryDisplayItems, CategoryDisplayItem, stripGroupPrefix } from '../../utils/category-group';
import { CommonModule } from '@angular/common';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Router } from '@angular/router';
import { GamepadService, UiAction } from '../../services/gamepad.service';
import { VodPlayerComponent } from '../../components/vod-player/vod-player';
import { SystemService } from '../../services/system.service';
import { DialogService } from '../../services/dialog.service';
import { DownloadService } from '../../services/download.service';
import { SeriesInfoData } from '../../components/series-info-dialog/series-info-dialog';
import { ControllerActionComponent } from "../../components/controller-action/controller-action";
import { ActionBarComponent } from "../../components/action-bar/action-bar";

@Component({
  standalone: true,
  selector: 'app-series',
  imports: [VirtualGridComponent, CommonModule, VodPlayerComponent, TranslocoModule, ControllerActionComponent, ActionBarComponent],
  templateUrl: './series.html',
  styleUrl: './series.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SeriesComponent implements OnInit, OnDestroy {
  @ViewChild('catalogueGrid') catalogueGrid?: VirtualGridComponent;
  private readonly _catalogue = new PagedCatalogue();
  onCatalogueRange(index: number) { this._catalogue.ensureIndex(index + 50); }
  @ViewChildren('categoryItem') categoryItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('seriesItem') seriesItems!: QueryList<ElementRef<HTMLElement>>;

  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);
  private _system = inject(SystemService);
  private _dialogService = inject(DialogService);
  private _transloco = inject(TranslocoService);
  private _downloads = inject(DownloadService);

  private _loadData$ = new ReplaySubject<void>(1);
  private readonly _destroy$ = new Subject<void>();
  private readonly _canInput$ = new BehaviorSubject<boolean>(true);
  private readonly _filter$ = new BehaviorSubject<string>('');

  private _unlockedChannelIds = new Set<number>();
  private _unlockedCategoryNames = new Set<string>();
  private _latestCategories: SeriesCategory[] = [];
  private _latestSeries: ISeriesShow[] = [];
  private _seriesInfoMap: Record<string, { episodesFetched: number; [key: string]: any }> = {};

  public systemConfig = {
    isShowingHiddenChannels: false,
    isSessionUnlockedAll: false,
  };

  public isShowingPlayer$ = new BehaviorSubject<boolean>(false);
  public currentPlayerTime$ = new BehaviorSubject<number>(0);
  public systemName$ = this._system.systemName$;

  public notFoundImage = this._system.NOT_FOUND_IMAGE_PATH;
  public Math = Math;
  public activeCategoryIndex: number = 0;
  public activeSeriesIndex: number = 0;
  public activeSection: 'category' | 'series' = 'category';
  public selectedSeries: ISeriesShow | null = null;
  public selectedSeason: ISeriesSeason | null = null;
  public selectedChannel: IChannel | null = null;
  public loadingSeriesIndex: number | null = null;
  public fetchError: string | null = null;
  public displayItems: CategoryDisplayItem<SeriesCategory>[] = [];
  private _expandedGroups = new Set<string>();
  public stripGroupPrefix = stripGroupPrefix;

  public filter$ = this._filter$
    .asObservable()
    .pipe(distinctUntilChanged(), shareReplay({ bufferSize: 1, refCount: true }));
  public hasFilter$ = this.filter$.pipe(map(f => !!f.trim().length));
  public selectedCategory$ = new BehaviorSubject<string | null>(null);
  public readonly CONTINUE_WATCHING = 'Continue watching';

  get isContinueWatching(): boolean {
    return this.selectedCategory$.value === this.CONTINUE_WATCHING;
  }

  getResumeEpisode(show: ISeriesShow): IChannel | null {
    let best: IChannel | null = null;
    for (const season of show.seasons) {
      for (const ep of season.episodes) {
        if ((ep.currentTime ?? 0) > 0) {
          if (!best || ep.season! > best.season! || (ep.season === best.season && ep.episode! > best.episode!)) {
            best = ep;
          }
        }
      }
    }
    return best ?? show.seasons[0]?.episodes[0] ?? null;
  }

  private getNextEpisode(show: ISeriesShow, current: IChannel): IChannel | null {
    const all = show.seasons.flatMap(s => s.episodes);
    const idx = all.findIndex(e => e.id === current.id);
    return idx >= 0 && idx < all.length - 1 ? all[idx + 1] : null;
  }

  resumeLabel(show: ISeriesShow): string {
    const ep = this.getResumeEpisode(show);
    return ep ? `S${ep.season}-EP${ep.episode}` : '';
  }

  public filteredCategories$: Observable<SeriesCategory[]> = combineLatest([this.filter$, this._loadData$])
    .pipe(
      withLatestFrom(this._system.defaultPlaylistId$),
      switchMap(([[f], defaultPlaylistId]) => from(Promise.all([
        window.electronAPI.getCategories(defaultPlaylistId, MediaTypeEnum.SERIES, f) as unknown as Promise<any[]>,
        window.electronAPI.getResumeChannels(defaultPlaylistId, MediaTypeEnum.SERIES) as unknown as Promise<IChannel[]>,
      ]))),
      map(([cats, resumeChannels]) => {
        const filtered = cats
          .filter((c: any) => !c.isFullyHidden || this.systemConfig.isShowingHiddenChannels)
          .map((c: any) => ({ ...c, isFullyLocked: !!c.isFullyLocked, isFullyHidden: !!c.isFullyHidden }))
          .sort((a: any, b: any) => a.isFullyLocked - b.isFullyLocked);
        const uniqueShows = new Set(resumeChannels.map(c => c.show).filter(Boolean));
        if (uniqueShows.size > 0 && !this._filter$.value.trim()) {
          return [{ name: this.CONTINUE_WATCHING, quantity: uniqueShows.size }, ...filtered] as SeriesCategory[];
        }
        return filtered as SeriesCategory[];
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

  private _channels$ = combineLatest([this.filter$, this.selectedCategory$, this._loadData$])
    .pipe(
      distinctUntilChanged(),
      withLatestFrom(this._system.defaultPlaylistId$),
      filter(([_, defaultPlaylistId]) => !!defaultPlaylistId),
      switchMap(([[filter, category], defaultPlaylistId]) => {
        if (!category) return of([]);
        if (category === this.CONTINUE_WATCHING) {
          return window.electronAPI.getResumeChannels(defaultPlaylistId, MediaTypeEnum.SERIES) as unknown as Observable<IChannel[]>;
        }
        return this._catalogue.open(defaultPlaylistId, MediaTypeEnum.SERIES, category!, filter, this.systemConfig.isShowingHiddenChannels);
      }),
      shareReplay({ bufferSize: 1, refCount: true })
    );

  public series$ = this._channels$
    .pipe(
      map(channels => this.setSeasonsFromSeries(channels)),
      shareReplay({ bufferSize: 1, refCount: true })
    );

  public isCategoryLocked(cat: SeriesCategory): boolean {
    return !!cat.isFullyLocked && !this.systemConfig.isSessionUnlockedAll && !this._unlockedCategoryNames.has(cat.name);
  }

  public isCategoryUnlocked(cat: SeriesCategory): boolean {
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

  private get _t() {
    return (k: string) => this._transloco.translate(k) as string;
  }

  private get _pageSelectOptions() {
    const t = this._t;
    return [
      {
        name: t('options.showAllInvisibleEpisodes'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          this.systemConfig.isShowingHiddenChannels = true;
          this.loadData();
        }
      },
      {
        name: t('options.hideAllInvisibleEpisodes'),
        callback: (_channel: IChannel | null) => {
          this.systemConfig.isShowingHiddenChannels = false;
          this.loadData();
        }
      },
      {
        name: t('options.unlockAllLockedEpisodes'),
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
          await window.electronAPI.clearAllProgress(playlistId, MediaTypeEnum.SERIES);
          this.loadData();
        }
      },
    ];
  }

  private get _categoryStartOptions() {
    const t = this._t;
    return [
      {
        name: t('options.lockAll'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.SERIES, categories[this.activeCategoryIndex].name, true);
          this.loadData();
        }
      },
      {
        name: t('options.unlockAll'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          const categories = await firstValueFrom(this.filteredCategories$);
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          await window.electronAPI.blockCategory(playlistId, MediaTypeEnum.SERIES, categories[this.activeCategoryIndex].name, false);
          this.loadData();
        }
      },
      {
        name: t('options.makeAllInvisible'),
        callback: async (_channel: IChannel | null) => {
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          const categories = await firstValueFrom(this.filteredCategories$);
          await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.SERIES, categories[this.activeCategoryIndex].name, true);
          this.loadData();
        }
      },
      {
        name: t('options.makeAllVisible'),
        callback: async (_channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          const categories = await firstValueFrom(this.filteredCategories$);
          const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
          await window.electronAPI.hideCategory(playlistId, MediaTypeEnum.SERIES, categories[this.activeCategoryIndex].name, false);
          this.loadData();
        }
      },
    ];
  }

  private get _seriesStartOptions() {
    const t = this._t;
    return [
      {
        name: t('options.lock'),
        callback: (channel: IChannel | null) => { if (channel) this._blockChannel(channel, true); }
      },
      {
        name: t('options.unlock'),
        callback: async (channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          if (channel) this._blockChannel(channel, false);
        }
      },
      {
        name: t('options.makeInvisible'),
        callback: (channel: IChannel | null) => { if (channel) this._hideChannel(channel, true); }
      },
      {
        name: t('options.makeVisible'),
        callback: async (channel: IChannel | null) => {
          if (!await this._requirePin()) return;
          if (channel) this._hideChannel(channel, false);
        }
      },
      {
        name: t('options.downloadSeries'),
        // The show tile carries no channel, so read the highlighted show straight off the grid.
        callback: async (_channel: IChannel | null) => {
          await this._downloadSeries(this._latestSeries[this.activeSeriesIndex]);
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
    this._system.bgVideoPaused$.next(true);
    this.loadData();
    this._system.catalogueChanged$.pipe(skip(1), takeUntil(this._destroy$)).subscribe(() => this.loadData());
    this._system.defaultPlaylistId$.pipe(
      filter(id => !!id),
      takeUntil(this._destroy$)
    ).subscribe(async id => {
      this._seriesInfoMap = await window.electronAPI.getSeriesInfoMap(id!);
      this._cdr.markForCheck();
    });

    this.filteredCategories$
      .pipe(takeUntil(this._destroy$))
      .subscribe(cats => {
        this._latestCategories = cats;
        this._rebuildDisplayItems();
        this._cdr.markForCheck();
      });

    this.series$
      .pipe(takeUntil(this._destroy$))
      .subscribe(series => this._latestSeries = series);

    this._gamepad.buttonPressed$
      .pipe(
        withLatestFrom(this.isShowingPlayer$),
        filter(([_, isShowingPlayer]) => !isShowingPlayer),
        takeUntil(this._destroy$)
      )
      .subscribe(async ([button]) => {
        if (!this._canInput$.value || button === null) return;

        const series = this._latestSeries;
        let changed = false;

        switch (button) {
          case 'tertiary': this._openSearch(); changed = true;                                   break;
          case 'l1':
          case 'left':     changed = this._handleGamepadLeft();                                  break;
          case 'r1':
          case 'right':    changed = this._handleGamepadRight(series);                           break;
          case 'down':     changed = this._handleGamepadDown(series);                            break;
          case 'up':       changed = this._handleGamepadUp(series);                              break;
          case 'confirm':  this._handleGamepadConfirm(series); changed = true;                   break;
          case 'cancel':   changed = this._handleGamepadCancel();                                break;
          case 'start':    await this._handleGamepadStart(series); changed = true;               break;
          case 'select':   this.showMultiChoiceDialog('global actions', null, true); changed = true; break;
        }

        if (changed) this._cdr.markForCheck();
      });
  }

  private _cols(): number {
    return 5;
  }

  private _handleGamepadLeft(): boolean {
    if (this.activeSection !== 'series') return false;
    if (this.activeSeriesIndex % this._cols() === 0) {
      this.activeSection = 'category';
    } else {
      this.activeSeriesIndex--;
      this.scrollSeriesIntoView();
    }
    return true;
  }

  private _handleGamepadRight(series: ISeriesShow[]): boolean {
    if (this.activeSection === 'category') {
      if (!!this.selectedCategory$.value && series?.length > 0) {
        this.activeSection = 'series';
        return true;
      }
      return false;
    }
    if (this.activeSection === 'series') {
      const cols = this._cols();
      const notLastInRow = (this.activeSeriesIndex + 1) % cols !== 0;
      const notLast = this.activeSeriesIndex < series.length - 1;
      if (notLastInRow && notLast) {
        this.activeSeriesIndex++;
        this.scrollSeriesIntoView();
        return true;
      }
    }
    return false;
  }

  private _handleGamepadDown(series: ISeriesShow[]): boolean {
    if (this.activeSection === 'category') {
      this._updateCategoryIndex(true);
      return true;
    }
    if (this.activeSection === 'series') {
      const cols = this._cols();
      if (this.activeSeriesIndex + cols < series.length) {
        this.activeSeriesIndex += cols;
        this.scrollSeriesIntoView();
        return true;
      }
    }
    return false;
  }

  private _handleGamepadUp(series: ISeriesShow[]): boolean {
    if (this.activeSection === 'category') {
      this._updateCategoryIndex(false);
      return true;
    }
    if (this.activeSection === 'series') {
      const cols = this._cols();
      if (this.activeSeriesIndex >= cols) {
        this.activeSeriesIndex -= cols;
        this.scrollSeriesIntoView();
        return true;
      }
    }
    return false;
  }

  private _handleGamepadConfirm(series: ISeriesShow[]) {
    if (this.activeSection === 'category') {
      const item = this.displayItems[this.activeCategoryIndex];
      if (item?.isGroup) this.toggleGroup(item.groupName);
      else if (item) this.selectCategory(item.data);
    } else if (this.activeSection === 'series') {
      this.selectSeries(series[this.activeSeriesIndex]);
    }
  }

  private _handleGamepadCancel(): boolean {
    if (this.activeSection === 'series') {
      this.activeSection = 'category';
      return true;
    } else {
      firstValueFrom(this.hasFilter$).then(hasFilter => {
        if (hasFilter) {
          this.updateFilter('');
        } else {
          this.goHome();
        }
      })
    }

    return true;
  }

  private async _handleGamepadStart(series: ISeriesShow[]) {
    if (this.isContinueWatching && this.activeSection === 'series') {
      this._canInput$.next(false);
      const result = await this._dialogService.openMultiChoice(
        series[this.activeSeriesIndex]?.name ?? '',
        null,
        [{ name: this._transloco.translate('options.removeFromHistory') as string, callback: async () => {} }]
      );
      this._canInput$.next(true);
      if (result === 0) await this.removeFromContinueWatching(series[this.activeSeriesIndex]);
    } else {
      this.showMultiChoiceDialog(this.selectedCategory$.value ?? '', null);
    }
  }

  async performCategoryRightClick(categoryIndex: number) {
    const item = this.displayItems[categoryIndex];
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
    this.displayItems = buildCategoryDisplayItems(this._latestCategories, this._expandedGroups);
  }

  async showMultiChoiceDialog(categoryName: string, channel: IChannel | null = null, isGlobalOptions: boolean = false) {
    this._canInput$.next(false);
    let options = this.activeSection === 'series' ? this._seriesStartOptions : this._categoryStartOptions;
    if (isGlobalOptions) options = this._pageSelectOptions;

    const result = await this._dialogService.openMultiChoice(categoryName, channel, options);
    this._canInput$.next(true);
    if (result === null) return;
    await Promise.resolve(options[result].callback(channel));
  }

  async updateFilter(newFilter: string | Event) {
    if (!(typeof newFilter === 'string')) return;
    this._filter$.next(newFilter);
    this.resetIndexes();
  }

  async selectCategory(category: SeriesCategory, index?: number) {
    if (index !== undefined) this.activeCategoryIndex = index;
    this.fetchError = null;
    if (this.isCategoryLocked(category)) {
      if (!await this._requirePin()) return;
      this._unlockedCategoryNames.add(category.name);
    }
    this.selectedCategory$.next(category.name);
    this.activeSeriesIndex = 0;
    this.selectedSeries = null;
    this.selectedSeason = null;
    this.selectedChannel = null;
    this.activeSection = 'series';
    this.scrollSeriesIntoView();
  }

  /**
   * Episodes are fetched lazily on first open, so anything that needs the real episode list
   * (playing or downloading) has to go through here first. Returns null when the fetch failed.
   */
  private async _ensureEpisodes(series: ISeriesShow): Promise<ISeriesShow | null> {
    const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
    const rawInfo = await window.electronAPI.getSeriesInfo(playlistId, series.name);
    if (rawInfo) this._seriesInfoMap[series.name] = rawInfo;
    const allEps = series.seasons.flatMap(s => s.episodes);
    const isPlaceholderOnly = allEps.length === 1 && allEps[0].season === 0 && allEps[0].episode === 0;
    const needsFetch = rawInfo && (rawInfo['episodesFetched'] === 0 || isPlaceholderOnly);

    if (!needsFetch) {
      const episodes = await window.electronAPI.getShowEpisodes(playlistId, series.name);
      return this.setSeasonsFromSeries(episodes)[0] ?? series;
    }

    const placeholder = series.seasons[0]?.episodes[0];
    if (!placeholder) return null;

    this.loadingSeriesIndex = this.activeSeriesIndex;
    this._cdr.markForCheck();

    let result: { success: boolean } | null = null;
    try {
      result = await window.electronAPI.fetchSeriesEpisodes(playlistId, placeholder.id);
    } catch (e) {
      console.error('[_ensureEpisodes] fetchSeriesEpisodes threw:', e);
    }

    this.loadingSeriesIndex = null;

    if (!result?.success) {
      this.fetchError = series.name;
      this._cdr.markForCheck();
      return null;
    }

    this._seriesInfoMap[series.name] = { ...rawInfo, episodesFetched: 1 };
    this.loadData();
    const episodes = await window.electronAPI.getShowEpisodes(playlistId, series.name);
    return this.setSeasonsFromSeries(episodes)[0] ?? series;
  }

  /** Whole show, episode by episode. */
  private async _downloadSeries(series: ISeriesShow | undefined) {
    if (!series) return;
    this._canInput$.next(false);
    const show = await this._ensureEpisodes(series);
    if (show) await this._downloads.downloadShow(show);
    this._canInput$.next(true);
    this._cdr.markForCheck();
  }

  /**
   * Options list for a single episode or a whole season, opened with Enter from inside the series
   * dialog. Lives here so every option list in this page is defined in one place.
   */
  private async _openEpisodeOrSeasonOptions(
    target: { episode?: IChannel; season?: ISeriesSeason },
  ): Promise<void> {
    const t = this._t;
    const { episode, season } = target;

    const heading = episode
      ? `S${episode.season ?? 0}-EP${episode.episode ?? 0}`
      : this._transloco.translate('series.season', { n: season?.season ?? 0 }) as string;

    const options = [
      {
        name: episode ? t('options.download') : t('options.downloadSeason'),
        callback: async () => {
          if (episode) await this._downloads.downloadEpisode(episode);
          else if (season) await this._downloads.downloadSeason(season);
        },
      },
    ];

    const choice = await this._dialogService.openMultiChoice(heading, episode ?? null, options);
    if (choice === null) return;
    await Promise.resolve(options[choice].callback());
  }

  async selectSeries(series: ISeriesShow, index?: number) {
    if (!series) return;
    if (index !== undefined) this.activeSeriesIndex = index;
    this.fetchError = null;
    this._canInput$.next(false);

    let show = series;

    if (this.isContinueWatching) {
      // Load all episodes to allow season browsing
      const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
      const allEpisodes = await window.electronAPI.getShowEpisodes(playlistId, series.name);
      show = this.setSeasonsFromSeries(allEpisodes)[0] ?? series;
    } else {
      const ensured = await this._ensureEpisodes(series);
      if (!ensured) { this._canInput$.next(true); return; }
      show = ensured;
    }

    // Build seriesInfo for dialog
    const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);
    const rawInfo = await window.electronAPI.getSeriesInfo(playlistId, show.name);
    if (rawInfo) this._seriesInfoMap[show.name] = rawInfo;
    const seriesInfo: SeriesInfoData | null = rawInfo ? {
      cover:       rawInfo['cover']       ?? '',
      backdrop:    rawInfo['backdrop']    ?? '',
      plot:        rawInfo['plot']        ?? '',
      cast:        rawInfo['cast']        ?? '',
      director:    rawInfo['director']    ?? '',
      genre:       rawInfo['genre']       ?? '',
      releaseDate: rawInfo['releaseDate'] ?? '',
      rating:      rawInfo['rating']      ?? '',
    } : null;

    // Find resume episode; if nearly finished advance to the next one
    let resumeEpisode = this.getResumeEpisode(show);
    let resumeTime = resumeEpisode?.currentTime ?? 0;
    if (resumeEpisode && resumeEpisode.duration > 0 && (resumeEpisode.duration - resumeTime) <= 50) {
      const next = this.getNextEpisode(show, resumeEpisode);
      if (next) { resumeEpisode = next; resumeTime = 0; }
    }

    const result = await this._dialogService.openSeriesInfo({
      show,
      seriesInfo,
      resumeEpisode,
      resumeTime,
      onOptions: target => this._openEpisodeOrSeasonOptions(target),
    });
    this._canInput$.next(true);
    if (!result) return;

    const { episode, startTime } = result;

    if (this.isChannelLocked(episode)) {
      this._canInput$.next(false);
      if (!await this._requirePin()) { this._canInput$.next(true); return; }
      this._unlockedChannelIds.add(episode.id);
      this._canInput$.next(true);
    }

    this.selectedSeries = show;
    this.selectedSeason = show.seasons.find(s => s.episodes.some(e => e.id === episode.id)) ?? show.seasons[0] ?? null;
    this.selectedChannel = episode;
    this.currentPlayerTime$.next(startTime);
    this.isShowingPlayer$.next(true);
    this._cdr.markForCheck();
  }

  async removeFromContinueWatching(show: ISeriesShow) {
    const currentIndex = this.activeSeriesIndex;
    const playlistId = await firstValueFrom(this._system.defaultPlaylistId$);

    const nextSeries$ = firstValueFrom(this.series$.pipe(skip(1)));
    await window.electronAPI.clearSeriesProgress(playlistId, show.name);
    this.loadData();

    const updated = await nextSeries$;
    if (updated.length === 0) {
      this.activeSection = 'category';
      this.activeCategoryIndex = 0;
      this.scrollCategoryIntoView();
    } else {
      this.activeSeriesIndex = Math.min(currentIndex, updated.length - 1);
      this.scrollSeriesIntoView();
    }
    this._cdr.markForCheck();
  }

  get hasPreviousEpisode(): boolean {
    if (!this.selectedChannel || !this.selectedSeason || !this.selectedSeries) return false;
    const epIdx = this.selectedSeason.episodes.findIndex(e => e.id === this.selectedChannel!.id);
    if (epIdx > 0) return true;
    const seasonIdx = this.selectedSeries.seasons.findIndex(s => s.season === this.selectedSeason!.season);
    return seasonIdx > 0;
  }

  get currentEpisodeIndex(): number {
    if (!this.selectedSeason || !this.selectedChannel) return 0;
    const idx = this.selectedSeason.episodes.findIndex(e => e.id === this.selectedChannel!.id);
    return idx >= 0 ? idx : 0;
  }

  get hasNextEpisode(): boolean {
    if (!this.selectedChannel || !this.selectedSeason || !this.selectedSeries) return false;
    const epIdx = this.selectedSeason.episodes.findIndex(e => e.id === this.selectedChannel!.id);
    if (epIdx < this.selectedSeason.episodes.length - 1) return true;
    const seasonIdx = this.selectedSeries.seasons.findIndex(s => s.season === this.selectedSeason!.season);
    return seasonIdx < this.selectedSeries.seasons.length - 1;
  }

  goToPreviousEpisode(currentTime: number) {
    if (!this.selectedSeason || !this.selectedSeries || !this.selectedChannel) return;
    window.electronAPI.updateChannelCurrentTime(this.selectedChannel.id, currentTime);
    this.selectedChannel.currentTime = Math.floor(currentTime);

    const epIdx = this.selectedSeason.episodes.findIndex(e => e.id === this.selectedChannel!.id);
    let prevEpisode: IChannel | null = null;

    if (epIdx > 0) {
      prevEpisode = this.selectedSeason.episodes[epIdx - 1];
    } else {
      const seasonIdx = this.selectedSeries.seasons.findIndex(s => s.season === this.selectedSeason!.season);
      if (seasonIdx > 0) {
        const prevSeason = this.selectedSeries.seasons[seasonIdx - 1];
        this.selectedSeason = prevSeason;
        prevEpisode = prevSeason.episodes[prevSeason.episodes.length - 1];
      }
    }

    if (!prevEpisode) return;
    this.currentPlayerTime$.next(0);
    this.selectedChannel = prevEpisode;
    this._cdr.markForCheck();
  }

  goToNextEpisode(currentTime: number) {
    if (!this.selectedSeason || !this.selectedSeries || !this.selectedChannel) return;
    window.electronAPI.updateChannelCurrentTime(this.selectedChannel.id, currentTime);
    this.selectedChannel.currentTime = Math.floor(currentTime);

    const epIdx = this.selectedSeason.episodes.findIndex(e => e.id === this.selectedChannel!.id);
    let nextEpisode: IChannel | null = null;

    if (epIdx < this.selectedSeason.episodes.length - 1) {
      nextEpisode = this.selectedSeason.episodes[epIdx + 1];
    } else {
      const seasonIdx = this.selectedSeries.seasons.findIndex(s => s.season === this.selectedSeason!.season);
      if (seasonIdx < this.selectedSeries.seasons.length - 1) {
        const nextSeason = this.selectedSeries.seasons[seasonIdx + 1];
        this.selectedSeason = nextSeason;
        nextEpisode = nextSeason.episodes[0];
      }
    }

    if (!nextEpisode) return;
    this.currentPlayerTime$.next(0);
    this.selectedChannel = nextEpisode;
    this._cdr.markForCheck();
  }

  onEpisodeSelectedFromPlayer(index: number) {
    if (!this.selectedSeason) return;
    const ep = this.selectedSeason.episodes[index];
    if (!ep) return;
    this.currentPlayerTime$.next(0);
    this.selectedChannel = ep;
    this._cdr.markForCheck();
  }

  goHome() {
    this._router.navigateByUrl('home');
  }

  fakePress(action: UiAction) {
    this._gamepad.setButtonPressed(action);
  }

  async closePlayer(currentTime: number) {
    this.activeSection = 'series';
    this.isShowingPlayer$.next(false);
    if (this.selectedChannel) {
      this.selectedChannel.currentTime = Math.floor(currentTime);
      await window.electronAPI.updateChannelCurrentTime(this.selectedChannel.id, currentTime);
    }
    this.loadData();
  }

  private resetIndexes() {
    this.activeCategoryIndex = 0;
    this.activeSeriesIndex = 0;
    this.selectedCategory$.next(null);
    this.selectedSeries = null;
    this.selectedSeason = null;
    this.selectedChannel = null;
    this.activeSection = 'category';
    this.scrollCategoryIntoView();
  }

  private _updateCategoryIndex(isDown: boolean) {
    if (isDown) {
      this.activeCategoryIndex = this.activeCategoryIndex < this.displayItems.length - 1
        ? this.activeCategoryIndex + 1 : 0;
    } else {
      this.activeCategoryIndex = this.activeCategoryIndex > 0
        ? this.activeCategoryIndex - 1 : this.displayItems.length - 1;
    }
    this.scrollCategoryIntoView();
  }

  private scrollCategoryIntoView() {
    const el = this.categoryItems?.get(this.activeCategoryIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollSeriesIntoView() {
    this._catalogue.ensureIndex(this.activeSeriesIndex + 50);
    this.catalogueGrid?.scrollToItem(this.activeSeriesIndex);
  }

  private setSeasonsFromSeries(channels: IChannel[]): ISeriesShow[] {
    return groupSeries(channels, this.systemConfig.isShowingHiddenChannels);
  }

  ngOnDestroy(): void {
    this._system.bgVideoPaused$.next(false);
    this._destroy$.next();
    this._destroy$.complete();
  }
}

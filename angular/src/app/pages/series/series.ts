import { ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChildren } from '@angular/core';
import { ElectronService } from '../../services/electron.service';
import { BehaviorSubject, combineLatest, distinctUntilChanged, filter, firstValueFrom, map, of, shareReplay, Subject, switchMap, takeUntil, withLatestFrom } from 'rxjs';
import { IChannel, ISeriesSeason, ISeriesShow, MediaTypeEnum, SeriesCategory } from '../../models/channel.model';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { GamepadService } from '../../services/gamepad.service';
import { FormsModule } from '@angular/forms';
import { SearchInputComponent } from '../../components/search-input/search-input';
import { VodPlayerComponent } from '../../components/vod-player/vod-player';
import { SystemService } from '../../services/system.service';

@Component({
  standalone: true,
  selector: 'app-series',
  imports: [CommonModule, FormsModule, SearchInputComponent, VodPlayerComponent],
  templateUrl: './series.html',
  styleUrl: './series.scss',
})
export class SeriesComponent implements OnInit, OnDestroy {
  @ViewChildren('categoryItem') categoryItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('seriesItem') seriesItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('seasonsItem') seasonItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('episodesItem') episodeItems!: QueryList<ElementRef<HTMLElement>>;

  private _electron = inject(ElectronService);
  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);
  private _system = inject(SystemService);

  private readonly _destroy$ = new Subject<void>();
  private readonly _filter$ = new BehaviorSubject<string>('');
  private readonly _currentTimeMap: Record<string, number> = {};

  public isShowingSearchBar$ = new BehaviorSubject<boolean>(false);
  public isShowingPlayer$ = new BehaviorSubject<boolean>(false);
  public currentPlayerTime$ = new BehaviorSubject<number>(0);
  public systemName$ = this._system.systemName$;

  public notFoundImage = this._system.NOT_FOUND_IMAGE_PATH;
  public activeCategoryIndex: number = 0;
  public activeSeriesIndex: number = 0;
  public activeSeasonIndex: number = 0;
  public activeEpisodeIndex: number = 0;
  public activeSection: 'category' | 'series' | 'episodes' | 'vod' = 'category';
  public selectedSeries: ISeriesShow | null = null;
  public selectedSeason: ISeriesSeason | null = null;
  public selectedChannel: IChannel | null = null;
  public filter$ = this._filter$
    .asObservable()
    .pipe(
      distinctUntilChanged(),
      shareReplay(1)
    );
  public hasFilter$ = this.filter$.pipe(map(f => !!f.trim().length));

  public selectedCategory$ = new BehaviorSubject<string | null>(null);

  public filteredCategories$ = this.filter$
    .pipe(
      withLatestFrom(this._system.defaultPlaylistId$),
      switchMap(([f, defaultPlaylistId]) => window.electronAPI.getCategories(defaultPlaylistId, MediaTypeEnum.SERIES, f)),
      shareReplay(1)
    );

  private _channels$ = combineLatest([this.filter$, this.selectedCategory$])
    .pipe(
      distinctUntilChanged(),
      withLatestFrom(this._system.defaultPlaylistId$),
      filter(([_, defaultPlaylistId]) => !!defaultPlaylistId),
      switchMap(([[filter, category], defaultPlaylistId]) => !category ? of([]) : window.electronAPI.getChannels(defaultPlaylistId, MediaTypeEnum.SERIES, category!, filter)),
      shareReplay(1)
    );

  public series$ = this._channels$
    .pipe(
      map(channels => this.setSeasonsFromSeries(channels)),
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
        const series = await firstValueFrom(this.series$);
        const selectedCategory = await firstValueFrom(this.selectedCategory$);

        switch (button) {
          case 'tertiary':
            this.isShowingSearchBar$.next(true);
          break;
          case 'left': {
            switch (this.activeSection) {
              case 'category':
              break;
              case 'series':
                this.activeSection = 'category';
                break;
              case 'episodes':
                if (this.activeEpisodeIndex > 0) {
                  this.activeEpisodeIndex -= 1;
                } else {
                  this.activeEpisodeIndex = ((this.selectedSeason?.episodes || []).length - 1);
                }
                this.scrollEpisodesIntoView();
                break;
              case 'vod':
                break;
            }
          }
          break;
          case 'right':
            switch (this.activeSection) {
              case 'category':
                if (!!selectedCategory && !!series?.length) {
                  this.activeSection = 'series';
                }
                break;
              case 'series':
                if (!!this.selectedSeries && !!this.selectedSeries.seasons?.length) {
                  this.activeSection = 'episodes';
                }
                break;
              case 'episodes':
                if (this.activeEpisodeIndex < ((this.selectedSeason?.episodes || []).length - 1)) {
                  this.activeEpisodeIndex += 1;
                } else {
                  this.activeEpisodeIndex = 0;
                }
                this.scrollEpisodesIntoView();
              break;
              case 'vod':
              break;
            }
          break;
          case 'down': {
            switch (this.activeSection) {
              case 'category':
                if (this.activeCategoryIndex < (categories.length - 1)) {
                  this.activeCategoryIndex += 1;
                } else {
                  this.activeCategoryIndex = 0;
                }
                this.scrollCategoryIntoView();
                break;
              case 'series':
                if (this.activeSeriesIndex < ((series || []).length - 1)) {
                  this.activeSeriesIndex += 1;
                } else {
                  this.activeSeriesIndex = 0;
                }
                this.scrollSeriesIntoView();
                break;
              case 'episodes': {
                if (this.activeSeasonIndex < ((this.selectedSeries?.seasons || []).length - 1)) {
                  this.activeSeasonIndex += 1;
                } else {
                  this.activeSeasonIndex = 0;
                }
                const selectedSeasonFromIndex = this.selectedSeries!.seasons[this.activeSeasonIndex];
                this.selectSeason(selectedSeasonFromIndex);
                this.scrollSeasonsIntoView();
              }
              break;
              case 'vod':
                this.activeSection = 'episodes';
                break;
            }
          }
          break;
          case 'up': {
            switch (this.activeSection) {
              case 'category':
                if (this.activeCategoryIndex > 0) {
                  this.activeCategoryIndex -= 1;
                } else {
                  this.activeCategoryIndex = categories.length - 1;
                }
                this.scrollCategoryIntoView();
                break;
              case 'series':
                if (this.activeSeriesIndex > 0) {
                  this.activeSeriesIndex -= 1;
                } else {
                  this.activeSeriesIndex = (series || []).length - 1;
                }
                this.scrollSeriesIntoView();
                break;
              case 'episodes': {
                if (this.activeSeasonIndex > 0) {
                  this.activeSeasonIndex -= 1;
                } else {
                  this.activeSeasonIndex = ((this.selectedSeries?.seasons || []).length - 1);
                }
                const selectedSeasonFromIndex = this.selectedSeries!.seasons[this.activeSeasonIndex];
                this.selectSeason(selectedSeasonFromIndex);
                this.scrollSeasonsIntoView();
              }
              break;
              case 'vod':
                break;
            }
          }
          break;
          case 'confirm': {
            switch (this.activeSection) {
              case 'category':
                const categories = await firstValueFrom(this.filteredCategories$);
                this.selectCategory(categories[this.activeCategoryIndex]);
              break;
              case 'series':
                const selectedSeriesFromIndex = series[this.activeSeriesIndex];
                this.selectSeries(selectedSeriesFromIndex!);
                break;
              case 'episodes':
                const selectedEpisodeFromIndex = this.selectedSeason!.episodes[this.activeEpisodeIndex];
                this.selectChannel(selectedEpisodeFromIndex);
                break;
              case 'vod':
                this.currentPlayerTime$.next(this._currentTimeMap[this.getSelectedChannelId()] || 0);
                this.isShowingPlayer$.next(true);
                break;
            }
          }
          break;
          case 'cancel': {
            switch (this.activeSection) {
              case 'category':
                this.goHome();
              break;
              case 'series':
                this.activeSection = 'category';
                break;
              case 'episodes':
                this.activeSection = 'series';
                break;
              case 'vod':
                this.activeSection = 'episodes';
                this.selectedChannel = null;
                break;
            }
          }
          break;
        }

        this._cdr.markForCheck();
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

  selectCategory(category: SeriesCategory, index? : number) {
    if (index !== undefined) this.activeCategoryIndex = index;
    this.selectedCategory$.next(category.name);
    this.activeSeriesIndex = 0;
    this.activeSeasonIndex = 0;
    this.activeEpisodeIndex = 0;
    this.selectedSeries = null;
    this.selectedSeason = null;
    this.selectedChannel = null;
    this.activeSection = 'series';
    this.scrollSeriesIntoView();
  }

  selectSeries(series: ISeriesShow, index?: number) {
    if (index !== undefined) this.activeSeriesIndex = index;
    this.selectedSeries = series;
    this.activeSeasonIndex = 0;
    this.activeEpisodeIndex = 0;
    this.selectedSeason = series.seasons[0];
    this.selectedChannel = null;
    this.activeSection = 'episodes';
    this.scrollSeasonsIntoView();
  }

  selectSeason(season: ISeriesSeason, index?: number) {
    if (index !== undefined) this.activeSeasonIndex = index;
    this.selectedSeason = season;
    this.activeEpisodeIndex = 0;
    this.selectedChannel = null;
    this.scrollEpisodesIntoView();
  }

  selectChannel(episode: IChannel, index?: number) {
    if (index !== undefined) this.activeEpisodeIndex = index;
    this.selectedChannel = episode;
    this.activeSection = 'vod';
  }

  goHome() {
    this._router.navigateByUrl('home');
  }

  closePlayer(currentTime: number) {
    this.activeSection = 'vod';
    this.isShowingPlayer$.next(false);

    const id = this.getSelectedChannelId();
    this._currentTimeMap[id] = currentTime;
  }

  private getSelectedChannelId() {
    return [this.selectedSeries?.name, this.selectedSeason?.season, this.selectedChannel?.episode].join("_");
  }

  private resetIndexes() {
    this.activeCategoryIndex = 0;
    this.activeSeriesIndex = 0;
    this.activeSeasonIndex = 0;
    this.activeEpisodeIndex = 0;
    this.selectedCategory$.next(null);
    this.selectedSeries = null;
    this.selectedSeason = null;
    this.selectedChannel = null;
    this.activeSection = 'category';
    this.scrollCategoryIntoView();
  }

  private scrollCategoryIntoView() {
    const el = this.categoryItems?.get(this.activeCategoryIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollSeriesIntoView() {
    const el = this.seriesItems?.get(this.activeSeriesIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollSeasonsIntoView() {
    const el = this.seasonItems?.get(this.activeSeasonIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollEpisodesIntoView() {
    const el = this.episodeItems?.get(this.activeEpisodeIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }

  private setSeasonsFromSeries(channels: IChannel[]) : ISeriesShow[] {
    const seriesList: ISeriesShow[] = [];

    channels.forEach(c => {
      let series = seriesList?.find(s => s.name === c.show);

      // if there is series but without logo and current line has logo, change to current one
      if (!!series && series.logo.length === 0 && c.logo!.length > 0) {
        series.logo = c.logo!;
      }
      // 🔎 find or create series
      else if (!series) {
        series = { name: c.show!, seasons: [], logo: c.logo! };
        seriesList.push(series);
      }

      // 🔎 find or create season
      let seasonObj = series.seasons.find(s => s.season === c.season);
      if (!seasonObj) {
        seasonObj = { season: c.season!, episodes: [] };
        series.seasons!.push(seasonObj);
      }

      seasonObj.episodes.push({ ...{ ...c, type: MediaTypeEnum.SERIES } as IChannel, episode: c.episode });
      return seasonObj;
    });

    return seriesList;
  };

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}

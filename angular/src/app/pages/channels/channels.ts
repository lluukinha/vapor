import { ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, OnInit, QueryList, ViewChild, ViewChildren } from '@angular/core';
import { ElectronService } from '../../services/electron.service';
import { BehaviorSubject, firstValueFrom, Subject, takeUntil } from 'rxjs';
import { ChannelCategory, IChannel } from '../../models/channel.model';
import { CommonModule } from '@angular/common';
import { PlayerComponent } from '../../components/player/player';
import { Router } from '@angular/router';
import { GamepadService } from '../../services/gamepad.service';

@Component({
  standalone: true,
  selector: 'app-channels',
  imports: [CommonModule, PlayerComponent],
  templateUrl: './channels.html',
  styleUrl: './channels.scss',
})
export class ChannelsComponent implements OnInit, OnDestroy {
  @ViewChildren('categoryItem') categoryItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChildren('channelItem') channelItems!: QueryList<ElementRef<HTMLElement>>;
  @ViewChild('player', { static: true }) playerRef!: PlayerComponent;

  private _electron = inject(ElectronService);
  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);

  private readonly _destroy$ = new Subject<void>();

  public liveCategories$ = this._electron.liveCategories$;

  public activeCategoryIndex: number = 0;
  public activeChannelIndex: number = 0;
  public activeSection: 'category' | 'channels' = 'category';
  public selectedCategory: ChannelCategory | null = null;
  public selectedChannel: IChannel | null = null;
  public canSetFullscreen$ = new BehaviorSubject<boolean>(false);

  ngOnInit() {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(async button => {
        if (button === null) return;
        const isFullscreen = !!document.fullscreenElement;
        const categories = await firstValueFrom(this.liveCategories$);

        switch (button) {
          case 'left':
            if (isFullscreen) break;
            if (this.activeSection === 'channels') {
              this.activeSection = 'category';
            }
          break;
          case 'right':
            if (isFullscreen) break;
            if (this.activeSection === 'category' && !!this.selectedCategory) {
              this.activeSection = 'channels';
            }
          break;
          case 'down': {
            if (isFullscreen) break;
            if (this.activeSection === 'category') {
              if (this.activeCategoryIndex < (categories.length - 1)) {
                this.activeCategoryIndex += 1;
              } else {
                this.activeCategoryIndex = 0;
              }
              this.scrollCategoryIntoView();
            }

            else if (this.activeSection === 'channels') {
              if (this.activeChannelIndex < (this.selectedCategory!.channels.length - 1)) {
                this.activeChannelIndex += 1;
              } else {
                this.activeChannelIndex = 0;
              }
              this.scrollChannelIntoView();
            }
          }
          break;
          case 'up': {
            if (isFullscreen) break;
            if (this.activeSection === 'category') {
              if (this.activeCategoryIndex > 0) {
                this.activeCategoryIndex -= 1;
              } else {
                this.activeCategoryIndex = categories.length - 1;
              }
              this.scrollCategoryIntoView();
            }

            else if (this.activeSection === 'channels') {
              if (this.activeChannelIndex > 0) {
                this.activeChannelIndex -= 1;
              } else {
                this.activeChannelIndex = this.selectedCategory!.channels.length - 1;
              }
              this.scrollChannelIntoView();
            }
          }
          break;
          case 'confirm': {
            if (isFullscreen) break;
            if (this.activeSection === 'category' && this.activeCategoryIndex !== null) {
              this.selectCategory(categories[this.activeCategoryIndex]);
            }
            else if (this.activeSection === 'channels' && this.activeChannelIndex !== null) {
              const selectedChannelFromIndex = this.selectedCategory!.channels[this.activeChannelIndex];
              if (selectedChannelFromIndex.name === this.selectedChannel?.name) {
                this.setPlayerFullscreen();
              } else {
                this.selectChannel(selectedChannelFromIndex!);
              }
            }
          }
          break;
          case 'cancel': {
            if (isFullscreen) {
              this.setPlayerFullscreen();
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

  setPlayerFullscreen() {
    const isFullscreen = !!document.fullscreenElement;
    this.playerRef.setFullscreen(!isFullscreen);
  }

  selectCategory(category: ChannelCategory) {
    this.selectedCategory = category;
    this.activeChannelIndex = 0;
    this.activeSection = 'channels';
  }

  selectChannel(channel: IChannel) {
    this.selectedChannel = channel;
    this.activeSection = 'channels';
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

  private scrollCategoryIntoView() {
    const el = this.categoryItems?.get(this.activeCategoryIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private scrollChannelIntoView() {
    const el = this.channelItems?.get(this.activeChannelIndex);
    el?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}

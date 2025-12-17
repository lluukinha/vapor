import { ChangeDetectorRef, Component, ElementRef, inject, OnDestroy, ViewChild } from '@angular/core';
import { ElectronService } from '../../services/electron.service';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { ChannelCategory, IChannel, ParsedPlaylist } from '../../models/channel.model';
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
export class ChannelsComponent implements OnDestroy {
  private _electron = inject(ElectronService);
  private _router = inject(Router);
  private _gamepad = inject(GamepadService);
  private _cdr = inject(ChangeDetectorRef);

  private readonly _destroy$ = new Subject<void>();

  public liveCategories$ = this._electron.liveCategories$;

  public activeCategoryIndex: number = 0;
  public activeChannelIndex: number = 0;
  public activeSection: 'category' | 'channels' | 'player' = 'category';
  public selectedCategory: ChannelCategory | null = null;
  public selectedChannel: IChannel | null = null;

  constructor() {
    this._gamepad.buttonPressed$
      .pipe(takeUntil(this._destroy$))
      .subscribe(async button => {
        if (button === null) return;
        const categories = await firstValueFrom(this.liveCategories$);

        switch (button) {
          case 'left':
            if (this.activeSection === 'channels') {
              this.activeSection = 'category';
            }
          break;
          case 'right':
            if (this.activeSection === 'category' && !!this.selectedCategory) {
              this.activeSection = 'channels';
            }
          break;
          case 'down': {
            if (this.activeSection === 'category' && this.activeCategoryIndex < (categories.length - 1)) {
              this.activeCategoryIndex += 1;
            }

            else if (this.activeSection === 'channels' && this.activeChannelIndex < (categories[this.activeCategoryIndex].channels.length - 1)) {
              this.activeChannelIndex += 1;
            }
          }
          break;
          case 'up': {
            if (this.activeSection === 'category' && this.activeCategoryIndex > 0) {
              this.activeCategoryIndex -= 1;
            }

            else if (this.activeSection === 'channels' && this.activeChannelIndex > 0) {
              this.activeChannelIndex -= 1;
            }
          }
          break;
          case 'confirm': {
            if (this.activeSection === 'category' && this.activeCategoryIndex !== null) {
              this.selectCategory(categories[this.activeCategoryIndex]);
            }

            else if (this.activeSection === 'channels' && this.activeChannelIndex !== null) {
              this.selectChannel(this.selectedCategory!.channels[this.activeChannelIndex]);
            }
          }
          break;
          case 'cancel': {
            if (this.activeSection === 'player') {
              this.activeSection = 'channels';
            }

            else if (this.activeSection === 'channels') {
              this.activeSection = 'category';
            }

            else {
              this.goHome();
            }
          }
          break;
        }

        this._cdr.detectChanges();
      });
  }

  selectCategory(category: ChannelCategory) {
    this.selectedCategory = category;
    this.activeChannelIndex = 0;
    this.activeSection = 'channels';
  }

  selectChannel(channel: IChannel) {
    this.selectedChannel = channel;
    this.activeSection = 'player';
  }

  goHome() {
    this._router.navigateByUrl('home');
  }

  ngOnDestroy(): void {
    this._destroy$.next();
    this._destroy$.complete();
  }
}

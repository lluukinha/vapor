import { Component, inject } from '@angular/core';
import { ChannelCategory, IChannel } from '../../models/channel.model';
import { ElectronService } from '../../services/electron.service';
import { CommonModule } from '@angular/common';
import { PlayerComponent } from '../../components/player/player';
import { Router } from '@angular/router';

@Component({
  standalone: true,
  selector: 'app-vod',
  imports: [CommonModule, PlayerComponent],
  templateUrl: './vod.html',
  styleUrl: './vod.scss',
})
export class VodComponent {
  private _electron = inject(ElectronService);
  private _router = inject(Router);

  public liveCategories$ = this._electron.vodCategories$;

  public selectedCategory?: ChannelCategory;
  public selectedChannel?: IChannel;

  openCategory(category: ChannelCategory) {
    this.selectedCategory = category;
  }

  selectChannel(channel: IChannel) {
    this.selectedChannel = channel;
  }

  goHome() {
    this._router.navigateByUrl('/home');
  }
}

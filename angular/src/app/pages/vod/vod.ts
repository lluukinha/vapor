import { Component, inject } from '@angular/core';
import { ChannelCategory, IChannel } from '../../models/channel.model';
import { ElectronService } from '../../services/electron.service';
import { CommonModule } from '@angular/common';
import { PlayerComponent } from '../../components/player/player';
import { Router } from '@angular/router';
import { BehaviorSubject, map, switchMap } from 'rxjs';
import { FormsModule } from '@angular/forms';

@Component({
  standalone: true,
  selector: 'app-vod',
  imports: [CommonModule, PlayerComponent, FormsModule],
  templateUrl: './vod.html',
  styleUrl: './vod.scss',
})
export class VodComponent {
  private _electron = inject(ElectronService);
  private _router = inject(Router);

  public liveCategories$ = this._electron.vodCategories$;

  public filter$ = new BehaviorSubject<string>('');

  public filteredCategories$ = this._electron.vodCategories$
    .pipe(
      switchMap(categories => this.filter$.pipe(map(f => {
        const filteredCategories: ChannelCategory[] = [];

        categories.forEach(c => {
          const movies = c.channels.filter(c => c.name.toLocaleLowerCase().search(f.toLocaleLowerCase()) > -1);
          if (movies.length > 1) {
            filteredCategories.push({ name: c.name, channels: movies })
          }
        })

        return filteredCategories;
      })))
    );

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

  updateFilter(event: any) {
    console.log({ event });
  }
}

import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';

@Component({
  selector: 'app-home',
  imports: [],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class HomeComponent {

  private _router = inject(Router);

  goLiveChannels() {
    this._router.navigateByUrl('/channels');
  }

  goVod() {
    this._router.navigateByUrl('/vod');
  }
}

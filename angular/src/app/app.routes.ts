import { Routes } from '@angular/router';
import { LoginComponent } from './pages/login/login';
import { ChannelsComponent } from './pages/channels/channels';

export const routes: Routes = [
  { path: 'login', component: LoginComponent },
  { path: 'channels', component: ChannelsComponent },
  { path: '**', redirectTo: 'login', pathMatch: 'full' }
];

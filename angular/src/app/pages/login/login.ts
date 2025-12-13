import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ElectronService } from '../../services/electron.service';
import { IptvService } from '../../services/iptv.service';
import { Router } from '@angular/router';

@Component({
  selector: 'app-login',
  templateUrl: './login.html',
  standalone: true,
  imports: [FormsModule]
})
export class LoginComponent {
  host = '';
  username = '';
  password = '';
  type = 'm3u_plus';
  output = 'ts';

  constructor(
    private electron: ElectronService,
    private iptv: IptvService,
    private router: Router
  ) {}

  async login() {
    const url = `${this.host}/get.php?username=${this.username}&password=${this.password}&type=${this.type}&output=${this.output}`;

    this.output = 'Baixando playlist...';

     try {
      const text = await this.electron.fetchText(url);
      console.log('🟢 Resposta recebida, tamanho:', text?.length);
      this.output = text.slice(0, 300);

      const channels = this.iptv.parseM3U(text);

      await this.electron.saveSession({
        host: this.host,
        username: this.username,
        password: this.password,
        raw: text,
        channels
      });

      console.log('💾 sessão salva');
      this.router.navigateByUrl('/channels');

    } catch (err) {
      console.error('🔴 Erro no login:', err);
      this.output = 'Erro ao baixar playlist';
    }

    // const text = await this.electronApi.fetchText(url);

    // if (!text.startsWith('#EXTM3U')) {
    //   this.output = 'Resposta inválida';
    //   return;
    // }

    // this.output = 'Playlist válida!';
  }
}
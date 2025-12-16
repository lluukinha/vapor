import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ElectronService } from '../../services/electron.service';
import { IptvService } from '../../services/iptv.service';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-login',
  templateUrl: './login.html',
  standalone: true,
  imports: [CommonModule, FormsModule]
})
export class LoginComponent {
  private _electron = inject(ElectronService);
  private _iptv = inject(IptvService);
  private _router = inject(Router);

  public host = '';
  public username = '';
  public password = '';
  public url = '';
  public outputMessage = "";
  public useUrl = false;
  // host = '';
  // username = '';
  // password = '';
  private type = 'm3u_plus';
  private output = 'ts';

  async login() {
    const url = this.useUrl ? this.url : `${this.host}/get.php?username=${this.username}&password=${this.password}&type=${this.type}&output=${this.output}`;

    this.outputMessage = 'Baixando playlist...';

     try {
      const text = await this._electron.fetchText(url);
      console.log('🟢 Resposta recebida, tamanho:', text?.length);

      if (!text.startsWith('#EXTM3U')) {
        this.outputMessage = 'Resposta inválida';
        return;
      }

      this.outputMessage = text.slice(0, 300);

      const channels = this._iptv.parseM3U(text);

      await this._electron.saveSession({
        host: this.host,
        username: this.username,
        password: this.password,
        url,
        channels
      });

      console.log('💾 sessão salva');
      this._router.navigateByUrl('/channels');

    } catch (err) {
      console.error('🔴 Erro no login:', err);
      this.outputMessage = 'Erro ao baixar playlist';
    }
  }
}
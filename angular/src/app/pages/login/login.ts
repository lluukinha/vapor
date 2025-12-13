import { Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ElectronService } from '../../services/electron.service';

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
  output = '';

  constructor(private electronApi: ElectronService) {}

  async login() {
    // const url =
    //   `${this.host}/get.php?username=${this.username}&password=${this.password}&type=m3u`;

    const urlTry = "";
    const url2 = "";

    const url = `${url2}/get.php?username=&password=&type=m3u_plus&output=ts`;

    this.output = 'Baixando playlist...';

     try {
      const text = await this.electronApi.fetchText(url);
      console.log('🟢 Resposta recebida, tamanho:', text?.length);
      this.output = text.slice(0, 300);
      console.log({ text });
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
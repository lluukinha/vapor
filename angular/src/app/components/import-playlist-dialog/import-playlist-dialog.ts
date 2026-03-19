import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, inject } from "@angular/core";
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from "@angular/forms";
import { MatDialogRef } from "@angular/material/dialog";
import { SystemService } from "../../services/system.service";
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

enum LoginTypeEnum {
  URL,
  USERNAME,
  FILE
};

@Component({
  standalone: true,
  selector: 'app-import-playlist-dialog',
  imports: [CommonModule, ReactiveFormsModule, MatProgressSpinnerModule],
  templateUrl: './import-playlist-dialog.html',
  styleUrl: './import-playlist-dialog.scss',
})
export class ImportPlaylistDialog {
  constructor(public dialogRef: MatDialogRef<ImportPlaylistDialog>) { }

  private _system = inject(SystemService);
  private _cdr = inject(ChangeDetectorRef);

  public loginType = LoginTypeEnum.USERNAME;
  public loginTypeEnum = LoginTypeEnum;
  public isLoading = false;
  public outputMessage = "";

  private type = 'm3u_plus';
  private output = 'ts';
  private _selectedFile: File | null = null;

  public form = new FormGroup({
    name:     new FormControl('', Validators.required),
    url:      new FormControl(''),
    host:     new FormControl(''),
    username: new FormControl(''),
    password: new FormControl(''),
  });

  get isFormValid(): boolean {
    const { name, url, host, username, password } = this.form.controls;
    if (!name.value?.trim()) return false;

    switch (this.loginType) {
      case LoginTypeEnum.URL:
        return !!url.value?.trim();
      case LoginTypeEnum.USERNAME:
        return !!host.value?.trim() && !!username.value?.trim() && !!password.value?.trim();
      case LoginTypeEnum.FILE:
        return !!this._selectedFile;
    }
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    this._selectedFile = input.files?.[0] ?? null;
    this._cdr.markForCheck();
  }

  async import() {
    if (!this.isFormValid) return;
    this.isLoading = true;

    const { name, url, host, username, password } = this.form.value;

    const realUrl = this.loginType === LoginTypeEnum.URL
      ? url!
      : `${host}/get.php?username=${username}&password=${password}&type=${this.type}&output=${this.output}`;

    const playlistInfo = {
      name: name!,
      url: realUrl,
      host: host!,
      login: username!,
      password: password!,
      isFile: this.loginType === LoginTypeEnum.FILE
    };

    const importResponse = await this._system.importPlaylist(playlistInfo, this._selectedFile ? await this._selectedFile.text() : null);
    this.isLoading = false;

    if (importResponse === null) {
      this.outputMessage = 'Error importing playlist. Try again.';
      this._cdr.markForCheck();
    }

    if (importResponse) {
      this.closeDialog();
    }
  }

  closeDialog() {
    this.dialogRef.close(null);
  }
}
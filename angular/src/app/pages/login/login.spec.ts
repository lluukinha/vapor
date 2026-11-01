import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { LoginComponent } from './login';
import { ElectronService } from '../../services/electron.service';
describe('playlist login',()=>{
  it('finishes the import before navigating home',async()=>{
    let finish!:(value:number)=>void;const savePlaylist=vi.fn(()=>new Promise(resolve=>finish=resolve));const navigateByUrl=vi.fn();
    TestBed.configureTestingModule({providers:[{provide:Router,useValue:{navigateByUrl}},{provide:ElectronService,useValue:{savePlaylist}}]})
      .overrideComponent(LoginComponent,{set:{imports:[],template:''}});
    const fixture=TestBed.createComponent(LoginComponent);const login=fixture.componentInstance;
    login.host='https://example.invalid';login.username='fixture';login.password='fixture';
    const pending=login.login();expect(navigateByUrl).not.toHaveBeenCalled();finish(1);await pending;expect(navigateByUrl).toHaveBeenCalledWith('/home');
  });
});

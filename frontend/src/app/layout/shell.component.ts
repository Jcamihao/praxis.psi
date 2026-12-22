import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import {
  CalendarDays,
  ChevronUp,
  House,
  KeyRound,
  LogOut,
  Menu,
  Monitor,
  ShieldCheck,
  UserRound,
  Users,
  X,
} from 'lucide-angular';
import { filter, map } from 'rxjs';
import { SessaoStore } from '../core/sessao.store';
import { AvatarComponent } from '../ui/avatar.component';
import { DialogComponent } from '../ui/dialog.component';
import { IconButtonComponent } from '../ui/icon-button.component';
import { IconComponent } from '../ui/icon.component';
import { NavItemComponent } from '../ui/nav-item.component';
import { NoticeComponent } from '../ui/notice.component';
import { WordmarkComponent } from '../ui/wordmark.component';

// Menu lateral preto de 232,8px (brandbook, secao 15 pede 196px; dono pediu mais largo e depois 3% menor, 2026-12-21). Abaixo de 832px vira barra no topo com menu
// recolhivel (botao com aria-expanded). Com senha provisoria nao ha navegacao: sobram o logo e o
// menu da conta com Sair (o guard trava as rotas do mesmo jeito).
@Component({
  selector: 'app-shell',
  host: {
    '(document:keydown.escape)': 'escape()',
    '(document:click)': 'cliqueFora($event)',
  },
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    AvatarComponent,
    DialogComponent,
    IconButtonComponent,
    IconComponent,
    NavItemComponent,
    NoticeComponent,
    WordmarkComponent,
  ],
  template: `
    <header
      class="lateral ds-inverse"
      [class.aberto]="menuAberto()"
      [class.sem-menu]="obrigatoria()"
    >
      <div class="lateral-topo">
        @if (obrigatoria()) {
          <span class="logo"><app-wordmark /></span>
        } @else {
          <a class="logo" routerLink="/"><app-wordmark /></a>
          <button
            #alternar
            app-icon-button
            type="button"
            class="lateral-alternar"
            tone="accent"
            aria-label="Menu"
            aria-controls="lateral-corpo"
            [attr.aria-expanded]="menuAberto()"
            [icon]="menuAberto() ? icones.X : icones.Menu"
            (click)="menuAberto.set(!menuAberto())"
          ></button>
        }
      </div>
      <div class="lateral-corpo" id="lateral-corpo">
        @if (!obrigatoria()) {
          <nav aria-label="Principal">
            <a
              app-nav-item
              routerLink="/"
              routerLinkActive
              [routerLinkActiveOptions]="{ exact: true }"
              ariaCurrentWhenActive="page"
              [icon]="icones.House"
            >
              Início
            </a>
            <a
              app-nav-item
              routerLink="/pacientes"
              routerLinkActive
              ariaCurrentWhenActive="page"
              [icon]="icones.UserRound"
            >
              Pacientes
            </a>
            <a
              app-nav-item
              routerLink="/agenda"
              routerLinkActive
              ariaCurrentWhenActive="page"
              [icon]="icones.CalendarDays"
            >
              Agenda
            </a>
            @if (ehAdmin()) {
              <a
                app-nav-item
                routerLink="/equipe"
                routerLinkActive
                ariaCurrentWhenActive="page"
                [icon]="icones.Users"
              >
                Equipe
              </a>
            }
          </nav>
        }
        @if (usuario(); as u) {
          <div class="conta" #conta>
            <button
              #contaBotao
              type="button"
              class="conta-botao"
              data-teste="conta"
              aria-haspopup="true"
              aria-controls="conta-menu"
              [attr.aria-expanded]="contaAberta()"
              (click)="contaAberta.set(!contaAberta())"
            >
              <app-avatar [name]="u.nome" [size]="34" />
              <span class="quem-texto">
                <span class="quem-nome">{{ u.nome }}</span>
                <span class="quem-clinica">{{ u.clinica.nome }}</span>
              </span>
              <app-icon class="conta-seta" [name]="icones.ChevronUp" />
            </button>
            @if (contaAberta()) {
              <div class="conta-menu" id="conta-menu">
                <div class="conta-menu-cabecalho">
                  <b>{{ u.nome }}</b>
                  <span>{{ u.email }}</span>
                </div>
                @if (!obrigatoria()) {
                  <a
                    class="item"
                    routerLink="/trocar-senha"
                    routerLinkActive
                    ariaCurrentWhenActive="page"
                  >
                    <app-icon [name]="icones.KeyRound" [size]="18" />Trocar senha
                  </a>
                  <a
                    class="item"
                    routerLink="/seguranca"
                    routerLinkActive
                    ariaCurrentWhenActive="page"
                  >
                    <app-icon [name]="icones.ShieldCheck" [size]="18" />Segurança
                  </a>
                }
                <button type="button" class="item" data-teste="sair" (click)="sair()">
                  <app-icon [name]="icones.LogOut" [size]="18" />Sair
                </button>
                <button
                  #pedir
                  type="button"
                  class="item"
                  data-teste="sair-todos"
                  (click)="pedirSairTodos()"
                >
                  <app-icon [name]="icones.Monitor" [size]="18" />Sair de todos os dispositivos
                </button>
              </div>
            }
          </div>
        }
      </div>
    </header>
    <main class="shell-conteudo">
      <div aria-live="polite">
        @if (senhaTrocada()) {
          <app-notice tone="success" data-teste="senha-trocada">
            Senha alterada. Use a nova senha no próximo acesso.
          </app-notice>
        }
      </div>
      <router-outlet />
    </main>
    <app-dialog
      [open]="confirmandoTodos()"
      title="Sair de todos os dispositivos"
      [confirmLabel]="saindoTodos() ? 'Saindo…' : 'Sair de todos'"
      [destructive]="true"
      (confirmed)="sairDeTodos()"
      (cancelled)="cancelarSairTodos()"
    >
      Você precisará entrar de novo em cada um.
      @if (erroTodos()) {
        <app-notice tone="error" data-teste="erro-sair-todos">
          Não deu para sair agora. Tente de novo.
        </app-notice>
      }
    </app-dialog>
  `,
  styles: `
    :host {
      --menu-largura: 232.8px;
      display: grid;
      grid-template-columns: var(--menu-largura) minmax(0, 1fr);
      align-content: start;
      min-height: 100vh;
      min-height: 100dvh;
    }
    .lateral {
      position: sticky;
      top: 0;
      align-self: start;
      display: flex;
      flex-direction: column;
      gap: var(--space-7);
      height: 100vh;
      height: 100dvh;
      padding: 26px;
      color: var(--text-on-inverse);
      background: var(--bg-inverse);
      border-radius: 0 18px 18px 0;
    }
    .logo {
      font-size: 32px;
      line-height: 1;
      color: inherit;
      text-decoration: none;
    }
    .lateral-alternar {
      display: none;
    }
    .lateral-corpo {
      display: flex;
      flex: 1;
      flex-direction: column;
      gap: var(--space-7);
      min-height: 0;
    }
    nav {
      display: grid;
      gap: 18px;
    }
    .conta {
      position: relative;
      margin-top: auto;
    }
    .conta-botao {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      width: 100%;
      min-height: var(--touch-min);
      padding: var(--space-1) 0;
      font: inherit;
      color: inherit;
      text-align: left;
      background: none;
      border: 0;
      border-radius: var(--radius-input);
      cursor: pointer;
    }
    .conta-botao:hover {
      background: var(--surface-inverse-raised);
    }
    .quem-texto {
      display: grid;
      flex: 1;
      min-width: 0;
    }
    .quem-nome {
      font-size: var(--type-ui);
      font-weight: 500;
      overflow-wrap: anywhere;
    }
    .quem-clinica {
      color: var(--text-on-inverse-3);
      font-size: var(--type-ui-sm);
      overflow-wrap: anywhere;
    }
    .conta-seta {
      color: var(--text-on-inverse-3);
    }
    .conta-menu {
      position: absolute;
      bottom: calc(100% + var(--space-2));
      left: 0;
      z-index: 10;
      display: flex;
      flex-direction: column;
      width: 280px;
      padding: var(--space-2);
      color: var(--text-1);
      background: var(--surface-card);
      border-radius: var(--radius-notice);
      box-shadow: var(--shadow-menu);
    }
    .conta-menu :focus-visible {
      outline-color: var(--focus-ring);
    }
    .conta-menu-cabecalho {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 10px var(--space-3);
      border-bottom: 1px solid var(--border-row);
      font-size: var(--type-ui-sm);
      overflow-wrap: anywhere;
    }
    .conta-menu-cabecalho span {
      color: var(--text-2);
      font-size: var(--type-label);
    }
    .item {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      min-height: var(--touch-min);
      padding: 0 var(--space-3);
      font: inherit;
      font-size: var(--type-ui);
      font-weight: 500;
      color: inherit;
      text-align: left;
      text-decoration: none;
      background: none;
      border: 0;
      border-radius: var(--radius-input);
      cursor: pointer;
    }
    .item:hover {
      background: var(--bg-page);
    }
    .item[aria-current='page'] {
      font-weight: 700;
    }
    .shell-conteudo {
      min-width: 0;
      max-width: var(--psi-work-max);
      padding: var(--space-7) var(--space-8);
    }
    @media (max-width: 831.98px) {
      :host {
        grid-template-columns: minmax(0, 1fr);
      }
      .lateral {
        z-index: 5;
        gap: 0;
        height: auto;
        max-height: 100dvh;
        padding: var(--space-3) var(--space-4);
        overflow-y: auto;
        border-radius: 0;
      }
      .lateral-topo {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-4);
      }
      .lateral-alternar {
        display: inline-grid;
      }
      .lateral-corpo {
        display: none;
        padding: var(--space-5) 0 var(--space-3);
      }
      .aberto .lateral-corpo,
      .sem-menu .lateral-corpo {
        display: flex;
      }
      .conta-menu {
        position: static;
        width: 100%;
        margin-top: var(--space-2);
      }
      .shell-conteudo {
        padding: var(--space-5);
      }
    }
  `,
})
export class ShellComponent {
  private readonly sessao = inject(SessaoStore);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly alternar = viewChild('alternar', { read: ElementRef });
  private readonly conta = viewChild('conta', { read: ElementRef });
  private readonly contaBotao = viewChild('contaBotao', { read: ElementRef });

  readonly icones = {
    CalendarDays,
    ChevronUp,
    House,
    KeyRound,
    LogOut,
    Menu,
    Monitor,
    ShieldCheck,
    UserRound,
    Users,
    X,
  };
  readonly usuario = this.sessao.usuario;
  readonly ehAdmin = this.sessao.ehAdmin;
  readonly obrigatoria = this.sessao.senhaProvisoria;
  readonly contaAberta = signal(false);
  // "Sair de todos os dispositivos" pede confirmacao num dialogo (Esc ou Voltar cancelam).
  readonly confirmandoTodos = signal(false);
  readonly saindoTodos = signal(false);
  readonly erroTodos = signal(false);
  // So conta na barra superior (abaixo de 832px); no desktop o menu fica sempre aberto.
  readonly menuAberto = signal(false);
  // Confirmacao leve da troca de senha: vem no state da navegacao e some na proxima.
  readonly senhaTrocada = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.lastSuccessfulNavigation?.extras.state?.['senhaTrocada'] === true),
    ),
    { initialValue: false },
  );

  constructor() {
    // Escolheu um destino: fecha o menu do celular e o menu da conta.
    this.router.events
      .pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        this.menuAberto.set(false);
        this.contaAberta.set(false);
      });
  }

  // Esc cancela a confirmacao aberta; depois fecha o menu da conta; por fim o menu do celular.
  escape(): void {
    if (this.confirmandoTodos()) this.cancelarSairTodos();
    else if (this.contaAberta()) this.fecharConta();
    else this.fecharMenu();
  }

  cliqueFora(evento: Event): void {
    const dentro = (this.conta()?.nativeElement as HTMLElement | undefined)?.contains(
      evento.target as Node,
    );
    if (this.contaAberta() && !dentro) this.contaAberta.set(false);
  }

  fecharConta(): void {
    this.contaAberta.set(false);
    this.focarConta();
  }

  // Esc fecha o menu do celular e devolve o foco ao botao que o abriu.
  fecharMenu(): void {
    if (!this.menuAberto()) return;
    this.menuAberto.set(false);
    (this.alternar()?.nativeElement as HTMLElement | undefined)?.focus();
  }

  async sair(): Promise<void> {
    await this.sessao.sair();
    void this.router.navigateByUrl('/login');
  }

  pedirSairTodos(): void {
    this.erroTodos.set(false);
    this.contaAberta.set(false);
    this.confirmandoTodos.set(true);
  }

  cancelarSairTodos(): void {
    if (this.saindoTodos()) return;
    this.confirmandoTodos.set(false);
    this.focarConta();
  }

  async sairDeTodos(): Promise<void> {
    if (this.saindoTodos()) return;
    this.saindoTodos.set(true);
    this.erroTodos.set(false);
    try {
      await this.sessao.sairDeTodos();
      void this.router.navigateByUrl('/login');
    } catch {
      this.erroTodos.set(true);
    } finally {
      this.saindoTodos.set(false);
    }
  }

  private focarConta(): void {
    afterNextRender(() => (this.contaBotao()?.nativeElement as HTMLElement | undefined)?.focus(), {
      injector: this.injector,
    });
  }
}

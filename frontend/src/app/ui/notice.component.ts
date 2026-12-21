import { Component, computed, input } from '@angular/core';
import { CircleAlert, CircleCheck, Info, ShieldAlert } from 'lucide-angular';
import { IconComponent } from './icon.component';

export type NoticeTone = 'info' | 'serious' | 'error' | 'success';

const ICONES = { info: Info, serious: ShieldAlert, error: CircleAlert, success: CircleCheck };

// Aviso (brandbook, "Avisos e retorno" e "pastel"): informativo (branco), serio (preto, icone azul: dado
// sensivel, acao sem volta, limite), erro (rosa) e sucesso (azul pastel), sempre com icone. Erro e sucesso
// sao anunciados a leitores de tela.
@Component({
  selector: 'app-notice',
  imports: [IconComponent],
  template: `<app-icon
      [name]="icone()"
      [size]="tone() === 'info' || tone() === 'serious' ? 20 : 18"
    /><span><ng-content /></span>`,
  host: {
    '[attr.data-tone]': 'tone()',
    '[attr.role]': "tone() === 'error' ? 'alert' : tone() === 'success' ? 'status' : null",
  },
  styles: `
    :host {
      display: flex;
      gap: var(--space-3);
      color: var(--text-1);
      font-size: var(--type-ui);
      line-height: 1.45;
    }
    :host([data-tone='info']),
    :host([data-tone='serious']) {
      padding: var(--space-4) 18px;
      font-weight: 700;
      background: var(--surface-card);
      border-radius: var(--radius-notice);
    }
    :host([data-tone='serious']) {
      color: var(--text-on-inverse);
      background: var(--bg-inverse);
    }
    :host([data-tone='serious']) app-icon {
      color: var(--accent);
    }
    :host([data-tone='error']),
    :host([data-tone='success']) {
      align-items: center;
      padding: var(--space-3) var(--space-4);
      border-radius: var(--radius-input);
    }
    :host([data-tone='error']) {
      background: var(--notice-error);
    }
    :host([data-tone='success']) {
      background: var(--notice-ok);
    }
  `,
})
export class NoticeComponent {
  readonly tone = input<NoticeTone>('info');
  protected readonly icone = computed(() => ICONES[this.tone()]);
}

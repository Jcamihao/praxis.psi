import { Component, booleanAttribute, computed, input } from '@angular/core';
import { LucideIconData } from 'lucide-angular';
import { IconComponent } from './icon.component';

export type ButtonVariant =
  'primary' | 'secondary' | 'dark' | 'white' | 'link' | 'soft' | 'disabled' | 'progress';
export type ButtonSize = 40 | 46 | 52 | 60;

// Variantes do manual: primario (azul, texto preto), secundario, escuro (confirmar em dialogo), branco e
// link (sobre preto: branco; contorno claro com onDark). "soft", "disabled" e "progress" sao nomes
// antigos mantidos: soft = secundario, disabled = primario apagado, progress = primario carregando
// (o atributo data-variant guarda o nome recebido).
@Component({
  selector: 'button[app-button], a[app-button]',
  imports: [IconComponent],
  template: `
    @if (loading()) {
      <i class="spinner" aria-hidden="true"></i>
    } @else if (icon(); as glyph) {
      <app-icon [name]="glyph" [size]="17" />
    }
    <ng-content />
  `,
  host: {
    '[attr.data-variant]': 'variant()',
    '[attr.data-size]': 'size()',
    '[attr.aria-busy]': 'look().busy ? true : null',
    '[class.full]': 'full()',
    '[class.on-dark]': 'onDark()',
    '[class.off]': 'look().off',
  },
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: var(--space-2);
      height: var(--control-md);
      padding: 0 var(--space-5);
      font: inherit;
      font-size: var(--type-ui);
      font-weight: 700;
      line-height: 1;
      white-space: nowrap;
      color: var(--text-on-accent);
      background: var(--accent);
      border: 0;
      border-radius: var(--radius-pill);
      cursor: pointer;
      text-decoration: none;
      transition: opacity var(--duration-fast) ease;
    }
    :host([data-size='40']) {
      height: var(--control-sm);
    }
    :host([data-size='52']) {
      height: var(--control-lg);
    }
    :host([data-size='60']) {
      height: var(--control-xl);
    }
    :host(.full) {
      width: 100%;
    }
    :host([data-variant='secondary']),
    :host([data-variant='soft']) {
      font-weight: 500;
      color: var(--text-1);
      background: transparent;
      box-shadow: inset 0 0 0 1px var(--border-control);
    }
    :host([data-variant='secondary'].on-dark),
    :host([data-variant='soft'].on-dark) {
      color: var(--text-on-inverse);
      box-shadow: inset 0 0 0 1px var(--praxis-gray);
    }
    :host([data-variant='dark']) {
      color: var(--text-on-inverse);
      background: var(--bg-inverse);
    }
    :host([data-variant='white']) {
      color: var(--text-1);
      background: var(--praxis-white);
    }
    :host([data-variant='link']) {
      height: auto;
      padding: 0;
      font-weight: 500;
      color: inherit;
      background: none;
      border-radius: 0;
      text-decoration: underline;
      text-underline-offset: 3px;
    }
    :host(.off),
    :host(:disabled) {
      opacity: 0.45;
      cursor: not-allowed;
    }
    :host([aria-busy='true']) {
      cursor: progress;
      pointer-events: none;
    }
    .spinner {
      flex: none;
      width: 16px;
      height: 16px;
      box-sizing: border-box;
      border: 2.5px solid currentColor;
      border-right-color: transparent;
      border-radius: 50%;
      animation: giro 0.8s linear infinite;
    }
    @keyframes giro {
      to {
        transform: rotate(360deg);
      }
    }
  `,
})
export class ButtonComponent {
  readonly variant = input<ButtonVariant>('primary');
  readonly size = input<ButtonSize>(46);
  readonly icon = input<LucideIconData>();
  readonly loading = input(false, { transform: booleanAttribute });
  readonly onDark = input(false, { transform: booleanAttribute });
  readonly full = input(false, { transform: booleanAttribute });

  protected readonly look = computed(() => {
    const variant = this.variant();
    return {
      busy: this.loading() || variant === 'progress',
      off: variant === 'disabled',
    };
  });
}

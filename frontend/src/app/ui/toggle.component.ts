import { Component, input, model } from '@angular/core';

// Interruptor (brandbook): 46x28, preto quando ligado. O texto ao lado diz o estado (ex.: "Obrigatorio" /
// "Opcional"), entao o sentido nao depende da cor.
@Component({
  selector: 'app-toggle',
  template: `
    <button
      type="button"
      role="switch"
      [attr.aria-checked]="checked()"
      (click)="checked.set(!checked())"
    >
      <i aria-hidden="true"></i>
    </button>
    <span class="texto">{{ checked() ? onLabel() : offLabel() }}</span>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: var(--space-2);
      font-size: var(--type-ui-sm);
      font-weight: 700;
    }
    button {
      position: relative;
      flex: none;
      width: 46px;
      height: 28px;
      padding: 0;
      background: var(--border-control);
      border: 0;
      border-radius: var(--radius-pill);
      cursor: pointer;
      transition: background-color var(--duration-fast) ease;
    }
    button[aria-checked='true'] {
      background: var(--bg-inverse);
    }
    i {
      position: absolute;
      top: 4px;
      left: 4px;
      width: 20px;
      height: 20px;
      background: var(--praxis-white);
      border-radius: 50%;
      transition: left var(--duration-fast) ease;
    }
    button[aria-checked='true'] i {
      left: 22px;
    }
  `,
})
export class ToggleComponent {
  readonly checked = model(false);
  readonly onLabel = input.required<string>();
  readonly offLabel = input.required<string>();
}

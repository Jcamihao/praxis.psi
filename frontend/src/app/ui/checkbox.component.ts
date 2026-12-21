import { Component, model } from '@angular/core';
import { Check } from 'lucide-angular';
import { IconComponent } from './icon.component';

// Caixa de confirmacao (brandbook): 22px, raio 5, preta com "check" branco quando marcada. O texto
// projetado e o nome acessivel.
@Component({
  selector: 'app-checkbox',
  imports: [IconComponent],
  template: `
    <button
      type="button"
      role="checkbox"
      [attr.aria-checked]="checked()"
      (click)="checked.set(!checked())"
    >
      <span class="caixa" aria-hidden="true">
        @if (checked()) {
          <app-icon [name]="marca" [size]="16" />
        }
      </span>
      <ng-content />
    </button>
  `,
  styles: `
    button {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      min-height: var(--touch-min);
      padding: 0;
      font: inherit;
      font-size: var(--type-ui);
      color: var(--text-1);
      background: none;
      border: 0;
      cursor: pointer;
    }
    .caixa {
      display: grid;
      flex: none;
      place-items: center;
      width: 22px;
      height: 22px;
      color: var(--text-on-inverse);
      background: var(--surface-card);
      border-radius: 5px;
      box-shadow: inset 0 0 0 1.5px var(--border-input);
    }
    button[aria-checked='true'] .caixa {
      background: var(--bg-inverse);
      box-shadow: none;
    }
  `,
})
export class CheckboxComponent {
  readonly checked = model(false);
  protected readonly marca = Check;
}

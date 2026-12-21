import { Component, input, output } from '@angular/core';
import { ButtonComponent } from './button.component';
import { EmptyStateComponent } from './empty-state.component';

// Estado de erro (brandbook): mesma forma do vazio, com a acao fixa "Tentar de novo".
@Component({
  selector: 'app-error-state',
  imports: [EmptyStateComponent, ButtonComponent],
  template: `
    <app-empty-state [message]="message()" role="alert">
      <button app-button type="button" (click)="retry.emit()">Tentar de novo</button>
    </app-empty-state>
  `,
})
export class ErrorStateComponent {
  readonly message = input.required<string>();
  readonly retry = output<void>();
}

import { Component, input } from '@angular/core';
import { CircleAlert } from 'lucide-angular';
import { IconComponent } from './icon.component';

// Campo do design system (brandbook, "Campos"): rotulo em negrito sempre visivel acima do controle
// projetado (input, select ou textarea com o mesmo id de "controlId"), dica opcional e erro sem vermelho
// (icone + mensagem em negrito; o controle leva aria-invalid para o contorno de 2px). Os estilos do
// controle vivem em styles.scss (.campo), porque o controle e conteudo projetado.
@Component({
  selector: 'app-field',
  imports: [IconComponent],
  template: `
    <label [attr.for]="controlId()">{{ label() }}</label>
    <ng-content />
    @if (hint(); as dica) {
      <p class="campo-dica" [id]="controlId() + '-dica'">{{ dica }}</p>
    }
    @if (error(); as mensagem) {
      <p class="campo-erro" role="alert" [id]="controlId() + '-erro'">
        <app-icon [name]="alerta" [size]="16" />{{ mensagem }}
      </p>
    }
  `,
  host: { class: 'campo' },
})
export class FieldComponent {
  readonly label = input.required<string>();
  readonly controlId = input.required<string>();
  readonly hint = input<string>();
  readonly error = input<string>();
  protected readonly alerta = CircleAlert;
}

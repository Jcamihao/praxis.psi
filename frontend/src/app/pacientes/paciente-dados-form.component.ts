import { Component, effect, input, output } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import {
  emailOpcional,
  focarPrimeiroErro,
  hojeLocal,
  mensagemCampo,
  nascimentoValido,
  nomeCurto,
  preenchido,
  telefoneValido,
} from '../core/formulario';
import { ButtonComponent } from '../ui/button.component';
import { FieldComponent } from '../ui/field.component';
import { NoticeComponent } from '../ui/notice.component';
import { Paciente } from './pacientes.service';

const OBRIGATORIO = {
  nome: 'Informe o nome do paciente.',
  nascimento: 'Informe uma data válida.',
  telefone: 'Informe um telefone válido.',
  email: 'Informe um e-mail válido.',
};

// Dados do formulario ja sem espacos nas pontas; campo opcional vazio chega como ''.
export interface DadosPaciente {
  nome: string;
  nascimento: string;
  telefone: string;
  email: string;
}

// Os 4 campos do paciente com as validacoes, em duas colunas quando ha largura. Serve ao dialogo de
// cadastro (sem botao proprio: o dialogo chama enviar()) e ao cartao de edicao da ficha. Quem usa decide
// o que fazer com os dados (POST ou PATCH) e informa enviando, erroGeral e confirmacao.
@Component({
  selector: 'app-paciente-dados-form',
  imports: [ReactiveFormsModule, ButtonComponent, FieldComponent, NoticeComponent],
  templateUrl: './paciente-dados-form.component.html',
  styleUrl: './paciente-dados-form.component.scss',
})
export class PacienteDadosFormComponent {
  // Quando muda, o formulario e preenchido com ele (ficha: o paciente carregado ou salvo).
  readonly paciente = input<Paciente | null>(null);
  readonly enviando = input(false);
  readonly erroGeral = input('');
  readonly confirmacao = input('');
  readonly rotuloSalvar = input('Salvar alterações');
  // Falso no dialogo: o botao de confirmar do dialogo chama enviar(); Enter ainda envia.
  readonly comBotao = input(true);
  readonly salvar = output<DadosPaciente>();

  readonly hoje = hojeLocal();
  readonly form = new FormGroup({
    nome: new FormControl('', { nonNullable: true, validators: [preenchido, nomeCurto] }),
    nascimento: new FormControl('', { nonNullable: true, validators: [nascimentoValido] }),
    telefone: new FormControl('', { nonNullable: true, validators: [telefoneValido] }),
    email: new FormControl('', { nonNullable: true, validators: [emailOpcional] }),
  });

  constructor() {
    effect(() => {
      const p = this.paciente();
      if (!p) return;
      this.form.reset({
        nome: p.nome,
        nascimento: p.nascimento ?? '',
        telefone: p.telefone ?? '',
        email: p.email ?? '',
      });
    });
  }

  erro(nome: keyof typeof OBRIGATORIO): string {
    return mensagemCampo(this.form.controls[nome], OBRIGATORIO[nome]);
  }

  limparNascimento(): void {
    this.form.controls.nascimento.setValue('');
    this.form.controls.nascimento.markAsDirty();
    document.getElementById('pc-nascimento')?.focus();
  }

  // Valida; se houver erro, mostra e foca o primeiro campo; senao emite os dados.
  enviar(): void {
    if (this.enviando()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      focarPrimeiroErro(this.form, 'pc');
      return;
    }
    const v = this.form.getRawValue();
    this.salvar.emit({
      nome: v.nome.trim(),
      nascimento: v.nascimento.trim(),
      telefone: v.telefone.trim(),
      email: v.email.trim(),
    });
  }
}

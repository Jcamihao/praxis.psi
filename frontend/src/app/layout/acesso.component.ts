import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { KeyRound, ShieldCheck, UserCheck } from 'lucide-angular';
import { IconComponent } from '../ui/icon.component';
import { WordmarkComponent } from '../ui/wordmark.component';

// Moldura das telas publicas (login e cadastro): formulario de um lado, promessa de sigilo do outro.
// Cada frase do painel precisa continuar verdadeira segundo seguranca.conteudo.ts (ids):
//   item 1 (dados cifrados, chave por clinica): `cifra`; nao diz "exclusiva" porque o servidor decifra para exibir.
//   item 2 (cada um ve o seu, RLS FORCE): `isolamento`.
//   item 3 (IA so propoe rascunho, troca por codigos, aprovacao humana, envio a terceiros): `ia` e `aprovado`.
// O link leva a /seguranca, onde estao os limites e o que ainda nao esta pronto.
@Component({
  selector: 'app-acesso',
  imports: [IconComponent, RouterLink, WordmarkComponent],
  template: `
    <main class="acesso-principal">
      <div class="acesso-coluna">
        <p class="acesso-logo"><app-wordmark /></p>
        <ng-content />
      </div>
    </main>
    <aside class="acesso-sigilo ds-inverse" aria-labelledby="sigilo-titulo">
      <div class="acesso-coluna">
        <h2 id="sigilo-titulo">Feito para o sigilo clínico</h2>
        <dl>
          <div>
            <dt>
              <span class="chip"><app-icon [name]="icones.KeyRound" /></span>
              Dados cifrados, com chave por clínica
            </dt>
            <dd>
              Nome, nascimento, telefone e e-mail do paciente e o texto dos documentos ficam
              cifrados no banco, com uma chave própria de cada clínica.
            </dd>
          </div>
          <div>
            <dt>
              <span class="chip"><app-icon [name]="icones.UserCheck" /></span>
              Cada um vê o que é seu
            </dt>
            <dd>
              Cada psicólogo acessa só os próprios pacientes. Nem quem administra a clínica lê
              prontuários de colegas.
            </dd>
          </div>
          <div>
            <dt>
              <span class="chip"><app-icon [name]="icones.ShieldCheck" /></span>
              Você aprova, sempre
            </dt>
            <dd>
              A IA só propõe rascunhos e só é usada para pacientes com consentimento. Antes de
              enviar, o sistema troca o nome do paciente, CPF, telefone, e-mail e endereço com
              número por códigos (o filtro reduz o risco, mas não é perfeito) e você confere o
              texto. Nada entra no prontuário sem a sua aprovação. O texto vai a um serviço de IA de
              terceiros, só depois da sua confirmação.
            </dd>
          </div>
        </dl>
        <p class="sigilo-link">
          <a routerLink="/seguranca">Veja o que protegemos e o que ainda não está pronto</a>
        </p>
      </div>
    </aside>
  `,
  // Preto, branco e azul (60/30/10), fundos chapados: coluna do formulario clara e painel de sigilo preto
  // (texto branco, 21:1; detalhe #C9C9CC). O azul fica so nos icones do painel.
  styles: `
    :host {
      display: grid;
      min-height: 100vh;
      min-height: 100dvh;
    }
    .acesso-principal {
      display: grid;
      align-items: center;
      padding: var(--space-8) var(--space-6);
    }
    .acesso-coluna {
      width: 100%;
      max-width: 26rem;
      margin-inline: auto;
    }
    .acesso-logo {
      margin: 0 0 var(--space-8);
      font-size: 26px;
      line-height: 1;
    }
    .acesso-sigilo {
      display: grid;
      align-items: center;
      padding: var(--space-10) var(--space-6);
      color: var(--text-on-inverse);
      background: var(--bg-inverse);
    }
    h2 {
      margin: 0 0 var(--space-8);
      font-size: var(--type-section-size);
      line-height: 1.1;
      letter-spacing: -0.03em;
      text-wrap: balance;
    }
    dl {
      display: grid;
      gap: var(--space-6);
      margin: 0;
    }
    dt {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      font-weight: 700;
    }
    dd {
      margin: var(--space-1) 0 0 calc(var(--avatar-sm) + var(--space-3));
      color: var(--text-on-inverse-2);
      font-size: var(--type-ui);
      line-height: 1.5;
    }
    .chip {
      display: grid;
      flex: none;
      place-items: center;
      width: var(--avatar-sm);
      height: var(--avatar-sm);
      color: var(--accent);
      background: var(--surface-inverse-raised);
      border-radius: 50%;
    }
    .sigilo-link {
      margin: var(--space-8) 0 0;
    }
    .sigilo-link a {
      color: var(--text-on-inverse);
      text-underline-offset: 3px;
    }
    @media (min-width: 60rem) {
      :host {
        grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
      }
      .acesso-sigilo {
        padding-inline: var(--space-14);
      }
    }
  `,
})
export class AcessoComponent {
  readonly icones = { KeyRound, ShieldCheck, UserCheck };
}

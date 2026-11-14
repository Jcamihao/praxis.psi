import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

export type TipoContaGoogle = 'PESSOAL' | 'CONSULTORIO';
export type EventoGoogle = {
  id: string;
  inicio: string;
  fim: string;
  modalidade: 'PRESENCIAL' | 'REMOTA';
  solicitarMeet?: boolean;
};
export type ResultadoEventoGoogle = { id: string; meetUrl: string | null };

// Adapter isolado. Testes injetam fake; nenhum chamador faz rede dentro da transacao.
export interface GoogleAgendaClient {
  urlAutorizacao(state: string, challenge: string): string;
  trocarCodigo(code: string, verifier: string): Promise<string>;
  criarEvento(
    refreshToken: string,
    evento: EventoGoogle,
  ): Promise<ResultadoEventoGoogle>;
  alterarEvento(
    refreshToken: string,
    eventoId: string,
    evento: EventoGoogle,
  ): Promise<ResultadoEventoGoogle>;
  cancelarEvento(refreshToken: string, eventoId: string): Promise<void>;
  revogar(refreshToken: string): Promise<void>;
}
export const GOOGLE_AGENDA_CLIENT = Symbol('GOOGLE_AGENDA_CLIENT');

const exigirEnv = (nome: string) => {
  const v = process.env[nome]?.trim();
  if (!v) throw new Error(`${nome} obrigatoria`);
  return v;
};

@Injectable()
export class GoogleAgendaHttpClient implements GoogleAgendaClient {
  urlAutorizacao(state: string, challenge: string): string {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: exigirEnv('PRAXIS_GOOGLE_CLIENT_ID'),
      redirect_uri: exigirEnv('PRAXIS_GOOGLE_REDIRECT_URI'),
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/calendar.events.owned',
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }).toString();
    return url.toString();
  }

  async trocarCodigo(code: string, verifier: string): Promise<string> {
    const resposta = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: exigirEnv('PRAXIS_GOOGLE_CLIENT_ID'),
        client_secret: exigirEnv('PRAXIS_GOOGLE_CLIENT_SECRET'),
        redirect_uri: exigirEnv('PRAXIS_GOOGLE_REDIRECT_URI'),
        grant_type: 'authorization_code',
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const dados = (await resposta.json().catch(() => null)) as {
      refresh_token?: unknown;
    } | null;
    if (!resposta.ok || typeof dados?.refresh_token !== 'string')
      throw new Error('google oauth indisponivel');
    return dados.refresh_token;
  }

  async criarEvento(
    refreshToken: string,
    evento: EventoGoogle,
  ): Promise<ResultadoEventoGoogle> {
    const accessToken = await this.access(refreshToken);
    const url = new URL(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    );
    url.searchParams.set('sendUpdates', 'none');
    if (evento.modalidade === 'REMOTA')
      url.searchParams.set('conferenceDataVersion', '1');
    const dados = await this.request(
      url,
      accessToken,
      'POST',
      this.body(evento),
    );
    const meetUrl = this.meet(dados);
    // O Meet pode aparecer alguns segundos depois da criacao do evento.
    if (evento.modalidade === 'REMOTA' && !meetUrl) {
      for (let i = 0; i < 3; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (i + 1)));
        const atual = await this.request(
          new URL(
            `https://www.googleapis.com/calendar/v3/calendars/primary/events/${evento.id}`,
          ),
          accessToken,
          'GET',
        );
        const urlMeet = this.meet(atual);
        if (urlMeet) return { id: evento.id, meetUrl: urlMeet };
      }
    }
    return { id: evento.id, meetUrl };
  }

  async alterarEvento(
    refreshToken: string,
    eventoId: string,
    evento: EventoGoogle,
  ): Promise<ResultadoEventoGoogle> {
    const accessToken = await this.access(refreshToken);
    const url = new URL(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventoId}`,
    );
    url.searchParams.set('sendUpdates', 'none');
    url.searchParams.set('conferenceDataVersion', '1');
    const dados = await this.request(
      url,
      accessToken,
      'PATCH',
      this.body(evento, true),
    );
    const meetUrl = this.meet(dados);
    if (evento.modalidade === 'REMOTA' && !meetUrl) {
      for (let i = 0; i < 3; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (i + 1)));
        const atual = await this.request(
          new URL(
            `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventoId}`,
          ),
          accessToken,
          'GET',
        );
        const urlMeet = this.meet(atual);
        if (urlMeet) return { id: eventoId, meetUrl: urlMeet };
      }
    }
    return { id: eventoId, meetUrl };
  }

  async cancelarEvento(refreshToken: string, eventoId: string): Promise<void> {
    const accessToken = await this.access(refreshToken);
    const url = new URL(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventoId}`,
    );
    url.searchParams.set('sendUpdates', 'none');
    await this.request(url, accessToken, 'DELETE');
  }

  async revogar(refreshToken: string): Promise<void> {
    const resposta = await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refreshToken }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!resposta.ok) throw new Error('google revogacao indisponivel');
  }

  private body(evento: EventoGoogle, alterar = false) {
    return {
      ...(!alterar ? { id: evento.id } : {}),
      summary: 'Compromisso',
      start: { dateTime: evento.inicio },
      end: { dateTime: evento.fim },
      ...(evento.modalidade === 'REMOTA' && evento.solicitarMeet !== false
        ? {
            conferenceData: {
              createRequest: {
                requestId: randomBytes(16).toString('hex'),
                conferenceSolutionKey: { type: 'hangoutsMeet' },
              },
            },
          }
        : evento.modalidade === 'PRESENCIAL' && alterar
          ? { conferenceData: null }
          : {}),
    };
  }

  private meet(dados: Record<string, unknown>): string | null {
    const links = dados['conferenceData'] as
      | { entryPoints?: Array<{ entryPointType?: string; uri?: string }> }
      | undefined;
    const uri =
      links?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri ??
      dados['hangoutLink'];
    return typeof uri === 'string' &&
      /^https:\/\/meet\.google\.com\/[a-z0-9-]+$/.test(uri)
      ? uri
      : null;
  }

  private async access(refreshToken: string): Promise<string> {
    const resposta = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: exigirEnv('PRAXIS_GOOGLE_CLIENT_ID'),
        client_secret: exigirEnv('PRAXIS_GOOGLE_CLIENT_SECRET'),
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const dados = (await resposta.json().catch(() => null)) as {
      access_token?: unknown;
    } | null;
    if (!resposta.ok || typeof dados?.access_token !== 'string')
      throw new Error('google agenda indisponivel');
    return dados.access_token;
  }

  private async request(
    url: URL,
    access: string,
    method: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    const resposta = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${access}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    if (method === 'DELETE' && resposta.status === 404) return {};
    const dados =
      method === 'DELETE'
        ? {}
        : ((await resposta.json().catch(() => null)) as Record<
            string,
            unknown
          > | null);
    if (!resposta.ok || !dados) throw new Error('google agenda indisponivel');
    return dados;
  }
}

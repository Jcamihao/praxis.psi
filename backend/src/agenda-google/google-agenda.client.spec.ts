import { GoogleAgendaHttpClient } from './google-agenda.client';

describe('GoogleAgendaHttpClient', () => {
  const original = global.fetch;

  beforeEach(() => {
    process.env.PRAXIS_GOOGLE_CLIENT_ID = 'cliente-de-teste';
    process.env.PRAXIS_GOOGLE_CLIENT_SECRET = 'segredo-de-teste';
    process.env.PRAXIS_GOOGLE_REDIRECT_URI =
      'http://localhost:3000/google/callback';
  });

  afterEach(() => {
    global.fetch = original;
  });

  it('usa ID aceito pelo Calendar e nao inclui paciente nem convite no evento', async () => {
    const client = new GoogleAgendaHttpClient();
    const eventId = '0123456789abcdef0123456789abcdef01234567';
    const calls: { url: string; init: RequestInit }[] = [];
    global.fetch = jest.fn(
      (input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url:
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.toString()
                : input.url,
          init: init ?? {},
        });
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve(
              calls.length === 1
                ? { access_token: 'access-falso' }
                : {
                    id: eventId,
                    conferenceData: {
                      entryPoints: [
                        {
                          entryPointType: 'video',
                          uri: 'https://meet.google.com/abc-defg-hij',
                        },
                      ],
                    },
                  },
            ),
        } as Response);
      },
    ) as typeof fetch;
    await client.criarEvento('refresh-falso', {
      id: eventId,
      inicio: '2027-01-01T10:00:00.000Z',
      fim: '2027-01-01T11:00:00.000Z',
      modalidade: 'REMOTA',
    });
    expect(eventId).toMatch(/^[0-9a-v]{5,1024}$/);
    const request = calls[1];
    expect(typeof request.init.body).toBe('string');
    const body = JSON.parse(request.init.body as string) as Record<
      string,
      unknown
    >;
    expect(body).toEqual(
      expect.objectContaining({ id: eventId, summary: 'Compromisso' }),
    );
    expect(body).not.toHaveProperty('attendees');
    expect(body).not.toHaveProperty('description');
    expect(body).not.toHaveProperty('location');
    expect(request.url).toContain('sendUpdates=none');
  });

  it('ao passar de remoto para presencial limpa conferenceData no PATCH', async () => {
    const client = new GoogleAgendaHttpClient();
    const calls: { url: string; init: RequestInit }[] = [];
    global.fetch = jest.fn(
      (input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url:
            typeof input === 'string'
              ? input
              : input instanceof URL
                ? input.toString()
                : input.url,
          init: init ?? {},
        });
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve(
              calls.length === 1
                ? { access_token: 'access-falso' }
                : { id: 'abcd1234' },
            ),
        } as Response);
      },
    ) as typeof fetch;
    const result = await client.alterarEvento('refresh-falso', 'abcd1234', {
      id: 'abcd1234',
      inicio: '2027-01-01T10:00:00.000Z',
      fim: '2027-01-01T11:00:00.000Z',
      modalidade: 'PRESENCIAL',
    });
    const request = calls[1];
    expect(request.init.method).toBe('PATCH');
    expect(request.url).toContain('conferenceDataVersion=1');
    expect(typeof request.init.body).toBe('string');
    expect(JSON.parse(request.init.body as string)).toEqual(
      expect.objectContaining({ conferenceData: null }),
    );
    expect(result.meetUrl).toBeNull();
  });
});

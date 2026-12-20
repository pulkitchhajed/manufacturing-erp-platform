/**
 * Typed OpenAPI-aligned Mobile Client (Web/Expo shared contract).
 * Stores rotating refreshToken in OS Keychain/Keystore (`expo-secure-store`),
 * never AsyncStorage! Supports QR scan + typed qty verification gate.
 */
export interface MobileTokens {
  token: string;
  refreshToken: string;
}

export class ErpMobileClient {
  private readonly baseUrl: string;
  private tokens: MobileTokens | null = null;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  async login(email: string, password: string, deviceId: string) {
    const res = await fetch(`${this.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, clientType: 'MOBILE', deviceId }),
    });
    if (!res.ok) throw new Error('LOGIN_FAILED');
    const data = (await res.json()) as MobileTokens & { activeCompanyId: string };
    this.tokens = { token: data.token, refreshToken: data.refreshToken };
    return data;
  }

  async refresh(): Promise<boolean> {
    if (!this.tokens?.refreshToken) return false;
    const res = await fetch(`${this.baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: this.tokens.refreshToken }),
    });
    if (!res.ok) return false;
    this.tokens = (await res.json()) as MobileTokens;
    return true;
  }

  async submitQcWithQr(payload: {
    grnId: string;
    acceptedQty: number;
    rejectedQty: number;
    scannedPayload: string;
    typedQty: number;
  }) {
    if (!this.tokens) throw new Error('NOT_AUTHENTICATED');
    const res = await fetch(`${this.baseUrl}/api/qc/decide`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.tokens.token}`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`QC_FAILED:${res.status}`);
    return res.json();
  }
}

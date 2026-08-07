import axios, { AxiosInstance } from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { HttpProxyAgent } from 'http-proxy-agent';
import dotenv from 'dotenv';

dotenv.config();

const MODEM_URL = process.env.MODEM_URL || 'http://192.168.1.1';
const PROXY_URL = process.env.PROXY_URL || '';

export interface ModemSms {
  index: number;
  phone: string;
  content: string;
  date: string;
  smstat: number; // 0 = unread, 1 = read
}

function createClient(): AxiosInstance {
  const config: any = {
    baseURL: MODEM_URL,
    timeout: 15000,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
  };

  if (PROXY_URL) {
    config.httpAgent = new HttpProxyAgent(PROXY_URL);
    config.httpsAgent = new HttpsProxyAgent(PROXY_URL);
    config.proxy = false;
  }

  return axios.create(config);
}

const client = createClient();

async function getSession(): Promise<{ sesInfo: string; tokInfo: string }> {
  const res = await client.get('/api/webserver/SesTokInfo');
  const xml = res.data as string;
  const sesInfo = xml.match(/<SesInfo>(.*?)<\/SesInfo>/)?.[1] || '';
  const tokInfo = xml.match(/<TokInfo>(.*?)<\/TokInfo>/)?.[1] || '';
  return { sesInfo, tokInfo };
}

function parseSmsList(xml: string): ModemSms[] {
  const messages: ModemSms[] = [];
  const msgRegex = /<Message>([\s\S]*?)<\/Message>/g;
  let match;

  while ((match = msgRegex.exec(xml)) !== null) {
    const block = match[1];
    const get = (tag: string) => {
      const m = block.match(new RegExp(`<${tag}>(.*?)</${tag}>`));
      return m ? m[1] : '';
    };

    messages.push({
      index: parseInt(get('Index')) || 0,
      phone: get('Phone'),
      content: get('Content').replace(/&#x2F;/g, '/'),
      date: get('Date'),
      smstat: parseInt(get('Smstat')) || 0,
    });
  }

  return messages;
}

/** Lightweight reachability check — tries to get a session token from the modem. */
export async function pingModem(): Promise<boolean> {
  try {
    await getSession();
    return true;
  } catch {
    return false;
  }
}

export async function fetchSms(page: number = 1, count: number = 20): Promise<ModemSms[]> {
  try {
    const { sesInfo, tokInfo } = await getSession();

    const body = `<?xml version="1.0" encoding="UTF-8"?><request><PageIndex>${page}</PageIndex><ReadCount>${count}</ReadCount><BoxType>1</BoxType><SortType>0</SortType><Ascending>0</Ascending><UnreadPreferred>0</UnreadPreferred></request>`;

    const res = await client.post('/api/sms/sms-list', body, {
      headers: {
        'Cookie': sesInfo,
        '__RequestVerificationToken': tokInfo,
      },
    });

    return parseSmsList(res.data);
  } catch (err: any) {
    console.error('[Modem] fetchSms failed:', err.message);
    return [];
  }
}

export async function deleteSms(index: number): Promise<boolean> {
  const { sesInfo, tokInfo } = await getSession();

  const body = `<?xml version="1.0" encoding="UTF-8"?><request><Index>${index}</Index></request>`;

  try {
    await client.post('/api/sms/delete-sms', body, {
      headers: {
        'Cookie': sesInfo,
        '__RequestVerificationToken': tokInfo,
      },
    });
    return true;
  } catch (err) {
    console.error(`[Modem] Failed to delete SMS #${index}:`, err);
    return false;
  }
}

export async function getSmsCount(): Promise<number> {
  try {
    const { sesInfo, tokInfo } = await getSession();

    const res = await client.get('/api/sms/sms-count', {
      headers: {
        'Cookie': sesInfo,
        '__RequestVerificationToken': tokInfo,
      },
    });
    const xml = res.data as string;
    const count = xml.match(/<LocalInbox>(\d+)<\/LocalInbox>/)?.[1];
    return parseInt(count || '0');
  } catch (err: any) {
    console.error('[Modem] getSmsCount failed:', err.message);
    return 0;
  }
}

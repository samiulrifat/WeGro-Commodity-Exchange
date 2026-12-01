/**
 * Someone besides the demo accounts, for the chain suites: an admin registers
 * and verifies them, and they sign in with a password of their own.
 */
import { randomInt } from 'node:crypto';
import type request from 'supertest';
import type { As } from './market';

export interface Person {
  id: string;
  phone: string;
  token: string;
}

export async function registerPerson(
  http: ReturnType<typeof request>,
  as: (token: string) => As,
  adminToken: string,
  role: 'buyer' | 'seller',
  fullName: string,
): Promise<Person> {
  const phone = `0193${String(randomInt(1e6, 1e7))}`;
  const reg = await as(adminToken)
    .post('/participants', {
      role,
      fullName,
      phone,
      nid: `${randomInt(2, 9)}${randomInt(1e8, 1e9)}`,
      dateOfBirth: '1984-04-04',
      district: 'DHAKA',
      address: 'Made-up trading address, Dhaka',
    })
    .expect(201);
  const id = reg.body.data.participant.id as string;
  await as(adminToken).post(`/participants/${id}/verify`).expect(200);
  const temp = reg.body.data.temporaryPassword as string;
  const login = await http
    .post('/api/auth/login')
    .send({ phone, password: temp })
    .expect(200);
  const changed = await as(login.body.data.accessToken as string)
    .post('/auth/change-password', {
      currentPassword: temp,
      newPassword: `${phone}-pw-ok`,
    })
    .expect(200);
  return {
    id,
    phone: reg.body.data.participant.phone as string,
    token: changed.body.data.accessToken as string,
  };
}

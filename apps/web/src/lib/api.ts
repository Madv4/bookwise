import superjson from 'superjson';
import { z } from 'zod';
import type { ReportFilter } from '@bookwise/shared';
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
const apiUrl = z
  .string()
  .url()
  .parse(
    (typeof window === 'undefined' ? process.env.API_URL : undefined) ??
      process.env.NEXT_PUBLIC_API_URL ??
      'http://localhost:4000',
  );
export async function apiCall<T>(
  procedure: string,
  input: unknown,
  output: z.ZodType<T, z.ZodTypeDef, unknown>,
  token?: string,
  query = false,
): Promise<T> {
  const serialized = JSON.stringify(superjson.serialize(input));
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(
    `${apiUrl}/trpc/${procedure}${query ? `?input=${encodeURIComponent(serialized)}` : ''}`,
    { method: query ? 'GET' : 'POST', headers, ...(query ? {} : { body: serialized }) },
  );
  const body: unknown = await response.json();
  if (!response.ok) {
    const error = z
      .object({ error: z.object({ json: z.object({ message: z.string() }) }) })
      .safeParse(body);
    throw new ApiError(
      error.success ? error.data.error.json.message : 'The request could not be completed.',
      response.status,
    );
  }
  const envelope = z.object({ result: z.object({ data: z.unknown() }) }).parse(body);
  return output.parse(
    superjson.deserialize(envelope.result.data as Parameters<typeof superjson.deserialize>[0]),
  );
}
export async function downloadInvoice(id: string, token: string) {
  const response = await fetch(`${apiUrl}/invoices/${encodeURIComponent(id)}/pdf`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error('Could not download invoice');
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `invoice-${id}.pdf`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function downloadReport(
  kind: 'appointments.csv' | 'revenue.csv' | 'revenue.pdf',
  filters: ReportFilter,
  token: string,
) {
  const params = new URLSearchParams(
    Object.entries(filters).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
  const response = await fetch(`${apiUrl}/exports/${kind}?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const error = z
      .object({ error: z.object({ message: z.string() }) })
      .safeParse(await response.json());
    throw new Error(error.success ? error.data.error.message : 'Could not download report');
  }
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${filters.from}-${filters.to}-${kind}`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

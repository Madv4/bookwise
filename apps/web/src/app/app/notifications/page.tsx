import { auth } from '@/auth';
import { redirect } from 'next/navigation';
import { NotificationLog } from '@/components/notifications';
export default async function NotificationPage() { const session = await auth(); if (session?.user?.role !== 'ADMIN') redirect('/app'); return <NotificationLog token={session.accessToken} />; }

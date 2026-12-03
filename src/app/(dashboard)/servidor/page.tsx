// Este programa é um software livre (Licença AGPLv3)
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default function ServidorRedirectPage() {
  redirect('/studio');
}

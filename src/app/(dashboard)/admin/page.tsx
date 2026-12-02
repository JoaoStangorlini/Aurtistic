// Este programa é um software livre (Licença AGPLv3)
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/utils/supabase/server';
import { getAdminPanelBootstrapAction } from './actions';
import { UnifiedAdminPanelClient } from '@/components/admin/UnifiedAdminPanelClient';

export const dynamic = 'force-dynamic';

interface AdminPageProps {
  searchParams?: Promise<{ org?: string; tab?: string }>;
}

export default async function AdminPage({ searchParams }: AdminPageProps) {
  const params = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login?next=/admin');
  }

  const bootstrap = await getAdminPanelBootstrapAction(params?.org);

  if (!bootstrap.ok) {
    return (
      <div className="relative z-10 min-h-screen text-fg">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
          <div className="backdrop-card space-y-4">
          <div className="border-b border-border-subtle pb-4 space-y-1">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary-text)]">
              Painel Administrativo
            </p>
            <h1 className="text-2xl font-black text-fg">Acesso restrito</h1>
          </div>

          <p className="text-sm text-fg-secondary">
            {bootstrap.error ||
              'Este painel é exclusivo para responsáveis/administradores de organização ou administradores globais da plataforma.'}
          </p>

          <div className="pt-2">
            <Link
              href="/labdiv"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent-primary text-on-accent-primary text-xs font-bold hover:opacity-90 transition-opacity"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              <span>Voltar ao espaço de trabalho</span>
            </Link>
          </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <UnifiedAdminPanelClient
      initialData={bootstrap}
      initialTab={(params?.tab === 'platform' || params?.tab === 'global') && bootstrap.isGlobalAdmin ? 'platform' : 'org'}
    />
  );
}

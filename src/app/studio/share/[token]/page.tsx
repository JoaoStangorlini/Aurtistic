// Este programa é um software livre (Licença AGPLv3)
import Link from 'next/link';
import type { Metadata } from 'next';
import { createClient } from '@/utils/supabase/server';
import { getPublicProjectShareAction } from '@/app/(dashboard)/organizacoes/studio-shares-actions';
import { StudioPublicShareClient } from '@/components/studio/StudioPublicShareClient';
import type { StudioPublicSharePayload } from '@aurtistic/studio-core';

interface PageProps {
  params: Promise<{ token: string }>;
}

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { token } = await params;
  const payload = await getPublicProjectShareAction(token);
  if (!payload?.ok || !payload.project?.title) {
    return {
      title: 'Link Indisponível | Studio Aurtistic',
      description: 'Este link de compartilhamento é inválido, expirou ou foi revogado.',
    };
  }
  return {
    title: `${payload.project.title} — Compartilhamento | Studio Aurtistic`,
    description: payload.project.summary || 'Visualização compartilhada de projeto no Studio Aurtistic.',
  };
}

export default async function StudioPublicSharePage({ params }: PageProps) {
  const { token } = await params;
  const cleanToken = (token || '').trim();

  const [supabase, rawPayload] = await Promise.all([
    createClient(),
    getPublicProjectShareAction(cleanToken),
  ]);

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const payload = rawPayload as unknown as StudioPublicSharePayload;

  if (!cleanToken || !payload?.ok || !payload.project || !payload.share) {
    return (
      <main className="min-h-screen bg-app text-fg flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-border-subtle bg-surface p-6 text-center space-y-4 shadow-xl">
          <div className="w-12 h-12 mx-auto rounded-full bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-500">
            <span className="material-symbols-outlined text-[24px]">link_off</span>
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-bold text-fg">
              Link de compartilhamento indisponível
            </h1>
            <p className="text-xs text-fg-muted leading-relaxed">
              {payload?.error ||
                'Este link de compartilhamento é inválido, expirou ou foi revogado pelo responsável do projeto.'}
            </p>
          </div>
          <div className="pt-2 flex items-center justify-center gap-2">
            <Link
              href="/login"
              className="px-4 py-2 rounded-xl bg-accent-primary text-on-accent-primary text-xs font-bold"
            >
              Entrar no Aurtistic
            </Link>
            <Link
              href="/"
              className="px-4 py-2 rounded-xl border border-border-subtle text-xs font-semibold text-fg-secondary hover:text-fg"
            >
              Início
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-app text-fg py-4">
      <StudioPublicShareClient
        token={cleanToken}
        initialPayload={payload}
        isAuthenticated={Boolean(user)}
        currentUserId={user?.id ?? null}
      />
    </main>
  );
}

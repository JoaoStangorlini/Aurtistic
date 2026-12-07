// Este programa é um software livre (Licença AGPLv3)
import { createClient } from '@/utils/supabase/server';
import { redirect } from 'next/navigation';
import { getUserOrganizationsAction } from '@/app/(dashboard)/organizacoes/actions';
import { getUserProfile } from '@/app/(dashboard)/actions';
import { DesignerPageClient } from '@/components/organizacoes/DesignerPageClient';
import { normalizeOrgBrandSlug, ORG_BRAND_PRESETS } from '@/lib/org-brand-tokens';
import { isUuid } from '@/lib/validators';

export const dynamic = 'force-dynamic';

export default async function DesignerPage({
  searchParams,
}: {
  searchParams?: Promise<{ org?: string; scope?: string; projectId?: string }>;
}) {
  const params = searchParams ? await searchParams : {};
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login?next=/designer');
  }

  const [orgsRes, profile] = await Promise.all([
    getUserOrganizationsAction(),
    getUserProfile(),
  ]);

  const organizations =
    orgsRes.ok && Array.isArray(orgsRes.organizations) ? orgsRes.organizations : [];

  const rawOrg = params?.org?.trim();
  const isPersonalParam = params?.scope === 'personal' || !rawOrg;

  let selectedOrg = null;
  if (!isPersonalParam && rawOrg) {
    selectedOrg =
      organizations.find((o) =>
        isUuid(rawOrg)
          ? o.id === rawOrg
          : o.slug === normalizeOrgBrandSlug(rawOrg)
      ) || null;
  }

  const normalizedSlug = selectedOrg
    ? normalizeOrgBrandSlug(selectedOrg.slug)
    : 'personal';
  const preset = selectedOrg
    ? ORG_BRAND_PRESETS[normalizedSlug] || ORG_BRAND_PRESETS.labdiv
    : null;
  const brandConfig = selectedOrg
    ? ((selectedOrg.brand_config as Record<string, unknown> | null) ||
        (preset as unknown as Record<string, unknown>))
    : null;

  return (
    <DesignerPageClient
      organizations={organizations}
      selectedOrg={selectedOrg}
      orgSlug={normalizedSlug}
      brandConfig={brandConfig}
      userId={user.id}
      userName={profile?.full_name || user.user_metadata?.full_name || null}
      userAvatarUrl={profile?.avatar_url || user.user_metadata?.avatar_url || null}
    />
  );
}

// Este programa é um software livre (Licença AGPLv3)
'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Preferences } from '@capacitor/preferences';
import AurtisticNavbar from './dashboard/AurtisticNavbar';

export default function Navbar({ 
  initialRole, 
  initialTargetHref 
}: { 
  initialRole: 'ADM' | 'LabDiv' | 'Convidado'; 
  initialTargetHref: string; 
}) {
  const pathname = usePathname();
  const router = useRouter();
  const targetHref = initialTargetHref;
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);

  const userRole = initialRole;
  const [isInIframe, setIsInIframe] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && (window.self !== window.top || window.location.search.includes('embed=1'))) {
      setIsInIframe(true);
    }
  }, []);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.self !== window.top) {
        setIsInIframe(true);
      }
    } catch {
      setIsInIframe(true);
    }
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    
    const checkWidgetIntent = async () => {
      try {
        const { value: openTaskId } = await Preferences.get({ key: 'widget_action_open_task' });
        if (openTaskId) {
          if (window.location.pathname !== '/studio') {
            router.push('/studio');
          }
        }
      } catch(e) {}
    };

    checkWidgetIntent();
    
    const listener = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) checkWidgetIntent();
    });

    return () => {
      listener.then(l => l.remove());
    };
  }, [router]);

  const PRIVATE_PREFIXES = [
    '/galeria', '/curriculo', '/portfolio', '/resumo', '/labdiv',
    '/organizacoes', '/servidor', '/studio', '/designer', '/admin', '/configuracoes-avancadas',
    '/configurar-notificacoes', '/configurar-widget', '/exportar-importar',
    '/relatar-bug', '/aurtistic', '/auth',
  ];
  const isKnownPrivate = pathname === '/' || PRIVATE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const isPublicShowcaseRoute =
    pathname.startsWith('/s/') ||
    pathname.startsWith('/convite/') ||
    (!isKnownPrivate && pathname.split('/').filter(Boolean).length === 1);

  const isPublicRoute =
    pathname === '/login' ||
    pathname.startsWith('/embed') ||
    isPublicShowcaseRoute ||
    isInIframe;

  if (isPublicRoute) {
    return null;
  }
  return <AurtisticNavbar />;


  const navLinks = [
    { name: 'Resumo', href: '/' },
    { name: 'Fotografia', href: '/galeria' },
    { name: 'Currículo', href: '/curriculo' },
    { name: 'Tarefas', href: '/labdiv' },
    { name: 'Servidor', href: '/servidor' },
  ];

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    router.replace(`${pathname}?q=${encodeURIComponent(val)}`, { scroll: false });
  };

  const handleNavClick = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    if (pathname === href || (pathname === '/' && href === '/')) {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      const main = document.querySelector('main');
      if (main) main.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <>
    <header className="sticky top-0 w-full z-50 bg-app/80 backdrop-blur-xl border-b border-border-subtle shrink-0">
      <div className="flex justify-between items-center px-3 sm:px-6 py-3 sm:py-4 max-w-7xl mx-auto w-full gap-2 sm:gap-4 overflow-hidden">
        
        {/* Left: Logo */}
        <div className="flex justify-start items-center gap-2 sm:gap-4 min-w-0">
          <Link href="/" className="text-base sm:text-xl font-['Bukra'] font-black tracking-tighter text-[#FFCC00] truncate">
            stangorlini.web
          </Link>
        </div>

        {/* Center: Navigation Links (Desktop) */}
        <nav className="hidden md:flex justify-center gap-4 lg:gap-8 items-center flex-1 mx-4">
          {navLinks.map(link => {
            const isActive = pathname === link.href || (pathname === '/' && link.href === '/');
            return (
              <Link 
                key={link.name}
                href={link.href}
                className={`font-medium transition-colors ${
                  isActive 
                    ? 'text-accent-primary font-bold border-b-[3px] border-accent-secondary pb-1' 
                    : 'text-fg-secondary hover:text-accent-primary'
                }`}
                onClick={(e) => handleNavClick(e, link.href)}
              >
                {link.name}
              </Link>
            );
          })}
        </nav>

        {/* Right: Search & ID */}
        <div className="flex justify-end items-center gap-1.5 sm:gap-4 shrink-0">
          <div className="relative hidden lg:block w-[200px]">
            <span className="material-symbols-outlined absolute left-2.5 top-1.5 text-fg-muted text-[18px]">search</span>
            <input 
              type="text" 
              placeholder="Buscar na página..." 
              onChange={handleSearchChange}
              className="w-full bg-surface border border-border-subtle rounded-full pl-9 pr-4 py-1 text-sm text-fg focus:outline-none focus:border-accent-primary transition-colors"
            />
          </div>
          
          {/* Mobile Search Icon */}
          <button 
            className="lg:hidden text-fg-muted hover:text-fg flex items-center justify-center transition-colors"
            onClick={() => {
              setIsMobileSearchOpen(!isMobileSearchOpen);
            }}
          >
            <span className="material-symbols-outlined">{isMobileSearchOpen ? 'close' : 'search'}</span>
          </button>
          
          <Link 
            href={targetHref}
            className="flex items-center gap-2 pl-1 pr-3 py-1 rounded-full border border-border-subtle bg-surface hover:border-accent-primary hover:bg-accent-primary/10 transition-colors group cursor-pointer shrink-0"
          >
            {userRole === 'Convidado' ? (
              <div className="w-7 h-7 rounded-full bg-surface border border-border-subtle flex items-center justify-center group-hover:border-accent-primary transition-colors">
                <span className="material-symbols-outlined text-[16px] text-fg-muted">person</span>
              </div>
            ) : (
              <img src={userRole === 'LabDiv' ? "/labdiv-logo.png" : "/perfil.jpeg"} alt="Perfil" className="w-7 h-7 rounded-full object-cover border border-border-subtle group-hover:border-accent-primary transition-colors" />
            )}

            <div className="flex items-center gap-1.5">
              <div className={`w-1.5 h-1.5 rounded-full ${userRole === 'Convidado' ? 'bg-[#8E8E8E]' : userRole === 'ADM' ? 'bg-accent-secondary' : 'bg-accent-primary'}`}></div>
              <span className="text-[10px] md:text-[11px] font-bold text-fg-secondary group-hover:text-fg uppercase tracking-wider truncate max-w-[80px] md:max-w-none">
                {userRole}
              </span>
            </div>
          </Link>
        </div>

      </div>

      {/* Mobile Search Dropdown */}
      {isMobileSearchOpen && (
        <div className="lg:hidden bg-app/95 backdrop-blur-xl border-b border-border-subtle px-6 py-4 absolute w-full left-0 top-full shadow-2xl flex">
          <div className="relative w-full">
            <span className="material-symbols-outlined absolute left-3 top-2 text-fg-muted text-[20px]">search</span>
            <input 
              type="text" 
              placeholder="Buscar na página..." 
              onChange={handleSearchChange}
              autoFocus
              className="w-full bg-surface border border-border-subtle rounded-full pl-10 pr-4 py-2 text-fg focus:outline-none focus:border-accent-primary transition-colors"
            />
          </div>
        </div>
      )}
    </header>

    {/* Mobile Bottom Floating Nav */}
    <div className="md:hidden fixed bottom-6 left-1/2 -translate-x-1/2 z-50">
      <div className="bg-surface/95 backdrop-blur-xl border border-border-subtle rounded-full p-2 flex items-center gap-1 shadow-[0_8px_32px_rgba(0,0,0,0.5)]">
        {navLinks.map(link => {
          const isActive = pathname === link.href || (pathname === '/' && link.href === '/');
          let icon = '';
          if (link.name === 'Resumo') icon = 'home';
          else if (link.name === 'Fotografia') icon = 'photo_camera';
          else if (link.name === 'Currículo') icon = 'contact_page';
          else if (link.name === 'Tarefas') icon = 'task_alt';
          else if (link.name === 'Servidor') icon = 'dns';

          return (
            <Link 
              key={link.name}
              href={link.href}
              className={`flex items-center justify-center rounded-full transition-all duration-300 ease-out ${
                isActive 
                  ? 'bg-accent-primary/20 text-accent-primary px-5 py-2.5 gap-2' 
                  : 'text-fg-muted hover:text-fg px-3 py-2.5'
              }`}
              onClick={(e) => handleNavClick(e, link.href)}
            >
              <span className="material-symbols-outlined text-[22px]">{icon}</span>
              {isActive && <span className="text-xs font-bold whitespace-nowrap">{link.name}</span>}
            </Link>
          );
        })}
      </div>
    </div>
    </>
  );
}

import { MenuIcon } from 'lucide-react'
import { useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { canSeeAuditLog } from '@/lib/access'
import type { Me } from '@/lib/session'
import { cn } from '@/lib/utils'
import { AccessBanner } from './AccessBanner'
import { AssistantPanel } from './AssistantPanel'

function navItems(me: Me) {
  return [
    { to: '/jobs', label: 'Jobs' },
    { to: '/timesheets', label: 'Timesheets' },
    ...(canSeeAuditLog(me) ? [{ to: '/audit', label: 'Audit log' }] : []),
    { to: '/prove-it', label: 'Prove it' },
  ]
}

function NavLinks({
  me,
  onNavigate,
  className,
}: {
  me: Me
  onNavigate?: () => void
  className?: string
}) {
  return (
    <nav aria-label="Main" className={className}>
      {navItems(me).map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              'rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground',
              isActive && 'bg-muted text-foreground',
            )
          }
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  )
}

export function AppShell({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <div className="flex min-h-svh flex-col">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4">
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="md:hidden"
                  aria-label="Open menu"
                />
              }
            >
              <MenuIcon />
            </SheetTrigger>
            <SheetContent side="left" className="w-64">
              <SheetHeader>
                <SheetTitle>CrewHub</SheetTitle>
              </SheetHeader>
              <NavLinks
                me={me}
                onNavigate={() => setMenuOpen(false)}
                className="flex flex-col gap-1 px-2"
              />
              <div className="mt-auto border-t p-4 text-sm">
                <p className="mb-2 text-muted-foreground">{me.name}</p>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={onSignOut}
                >
                  Sign out
                </Button>
              </div>
            </SheetContent>
          </Sheet>
          <span className="font-semibold">CrewHub</span>
          <NavLinks me={me} className="ml-4 hidden gap-1 md:flex" />
          <div className="ml-auto hidden items-center gap-3 md:flex">
            <span className="text-sm text-muted-foreground">{me.name}</span>
            <Button variant="outline" size="sm" onClick={onSignOut}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <AccessBanner me={me} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-24">
        <Outlet />
      </main>
      {/* Keyed by user so one person never sees another person's conversation. */}
      <AssistantPanel key={me.id} me={me} />
    </div>
  )
}

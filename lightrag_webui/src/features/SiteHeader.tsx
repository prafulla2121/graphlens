import Button from '@/components/ui/Button'
import { entryHomeHref } from '@/lib/pathPrefix'
import { SiteInfo, backendBaseUrl, DEMO_MODE } from '@/lib/constants'
import AppSettings from '@/components/AppSettings'
import { TabsList, TabsTrigger } from '@/components/ui/Tabs'
import { useSettingsStore } from '@/stores/settings'
import { useAuthStore, useBackendState } from '@/stores/state'
import { cn } from '@/lib/utils'
import { useTranslation } from 'react-i18next'
import { navigationService } from '@/services/navigation'
import { LogOutIcon, BookOpenIcon } from 'lucide-react'
import GraphLensMark from '@/components/icons/GraphLensMark'
import GithubIcon from '@/components/icons/GithubIcon'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/Tooltip'
import TouchDescriptionPopover from '@/components/ui/TouchDescriptionPopover'

interface NavigationTabProps {
  value: string
  currentTab: string
  children: React.ReactNode
}

function NavigationTab({ value, currentTab, children }: NavigationTabProps) {
  return (
    <TabsTrigger
      value={value}
      className={cn(
        'font-display cursor-pointer px-2.5 py-1 text-[15px] font-semibold transition-colors',
        currentTab === value ? '!bg-primary !text-primary-foreground' : 'hover:bg-background/60 hover:text-foreground'
      )}
    >
      {children}
    </TabsTrigger>
  )
}

function TabsNavigation() {
  const storedTab = useSettingsStore.use.currentTab()
  const currentTab = DEMO_MODE && storedTab === 'documents' ? 'explore' : storedTab
  const { t } = useTranslation()

  return (
    <div className="flex h-9 max-w-full self-center overflow-x-auto">
      <TabsList className="h-full gap-1">
        <NavigationTab value="explore" currentTab={currentTab}>
          Explore
        </NavigationTab>
        <NavigationTab value="compare" currentTab={currentTab}>
          Compare
        </NavigationTab>
        {!DEMO_MODE && (
          <NavigationTab value="documents" currentTab={currentTab}>
            {t('header.documents')}
          </NavigationTab>
        )}
        <NavigationTab value="knowledge-graph" currentTab={currentTab}>
          {t('header.knowledgeGraph')}
        </NavigationTab>
        <NavigationTab value="retrieval" currentTab={currentTab}>
          {t('header.retrieval')}
        </NavigationTab>
      </TabsList>
    </div>
  )
}

export default function SiteHeader() {
  const { t } = useTranslation()
  const { isGuestMode, coreVersion, apiVersion, username, webuiTitle, webuiDescription } = useAuthStore()
  const theme = useSettingsStore.use.theme()
  // Tri-state on purpose — 'unknown' (no successful /health yet) hides the
  // entry point rather than guessing; see apiDocsCapability in stores/state.ts.
  const apiDocsCapability = useBackendState.use.apiDocsCapability()
  // /docs renders Swagger UI itself; the theme query param keeps it visually
  // consistent with the WebUI ('system' falls back to the OS preference).
  const apiDocsUrl = `${backendBaseUrl}/docs?theme=${theme === 'system' ? 'auto' : theme}`

  const versionDisplay = (coreVersion && apiVersion)
    ? `${coreVersion}/${apiVersion}`
    : null;

  // Check if frontend needs rebuild (apiVersion ends with warning symbol)
  const hasWarning = apiVersion?.endsWith('⚠️');
  const versionTooltip = hasWarning
    ? t('header.frontendNeedsRebuild')
    : versionDisplay ? `v${versionDisplay}` : '';

  const handleLogout = () => {
    navigationService.navigateToUnauthenticated();
  }

  return (
    <header className="bg-background/95 supports-[backdrop-filter]:bg-background/70 sticky top-0 z-50 flex min-h-12 w-full flex-wrap items-center gap-x-3 border-b px-3 backdrop-blur md:px-4">
      <div className="flex h-12 items-center">
        {/* Document-relative brand link: under HashRouter the pathname always
            names this entry, so this resolves back to THIS entry — never a
            cross-entry jump, under any proxy prefix or the dev server's
            file-per-entry layout (see entryHomeHref). */}
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <a href={entryHomeHref(window.location.pathname)} className="focus-visible:ring-ring flex items-center rounded-md focus-visible:ring-2 focus-visible:outline-none">
                <GraphLensMark className="mr-2 size-6" />
                <span className="font-display text-xl font-bold tracking-tight">{SiteInfo.name}</span>
                {webuiTitle && webuiTitle !== SiteInfo.name && (
                  <>
                    <span className="mx-1 text-xs text-gray-500 dark:text-gray-400" aria-hidden="true">|</span>
                    <span className="text-sm font-medium">{webuiTitle}</span>
                  </>
                )}
              </a>
            </TooltipTrigger>
            {webuiDescription && (
              <TooltipContent side="bottom">
                {webuiDescription}
              </TooltipContent>
            )}
          </Tooltip>
        </TooltipProvider>
        <TouchDescriptionPopover description={webuiDescription} />
      </div>

      <div className="order-3 flex w-full items-center justify-center pb-2 md:order-none md:w-auto md:flex-1 md:pb-0">
        <TabsNavigation />
        {isGuestMode && !DEMO_MODE && (
          <div className="ml-2 self-center px-2 py-1 text-xs bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200 rounded-md">
            {t('login.guestMode', 'Guest Mode')}
          </div>
        )}
      </div>

      <nav className="ml-auto flex items-center justify-end md:ml-0">
        <div className="flex items-center gap-2">
          {versionDisplay && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="text-muted-foreground mr-1 hidden cursor-default text-xs md:inline">
                    v{versionDisplay}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {versionTooltip}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          {/* asChild makes the ANCHOR the single interactive control — a
              <button> wrapping an <a> is invalid nested interactive content.
              The aria-label names the link itself, not only its tooltip. */}
          {apiDocsCapability === 'available' && (
            <Button asChild variant="ghost" size="icon" side="bottom" tooltip={t('header.apiDocs')}>
              <a
                href={apiDocsUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('header.apiDocs')}
              >
                <BookOpenIcon className="size-4" aria-hidden="true" />
              </a>
            </Button>
          )}
          <Button asChild variant="ghost" size="icon" side="bottom" tooltip={t('header.projectRepository')}>
            <a
              href={SiteInfo.github}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('header.projectRepository')}
            >
              <GithubIcon className="size-4" />
            </a>
          </Button>
          <AppSettings />
          {!isGuestMode && !DEMO_MODE && (
            <Button
              variant="ghost"
              size="icon"
              side="bottom"
              tooltip={`${t('header.logout')} (${username})`}
              onClick={handleLogout}
            >
              <LogOutIcon className="size-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </nav>
    </header>
  )
}

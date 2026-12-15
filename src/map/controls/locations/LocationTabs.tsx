import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { memo, useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useDebounceValue } from 'usehooks-ts';
import { DrawerSearchField } from '../../components/DrawerSearchField';
import drawerStyles from '../../components/MapDrawer.module.css';
import type { LocationTabName } from '../../locationUtils';
import { PrimaryCategoryIcon } from './PrimaryCategoryIcon';

type LocationTabsProps = {
    tabs: {
        label: LocationTabName;
        content: (searchQuery: string) => ReactNode;
    }[];
    allContent: (searchQuery: string) => ReactNode;
    initialSearchQuery?: string;
    initialTab?: LocationTabName;
    onSearchChanged: (searchQuery: string) => void;
    onSearchCleared: () => void;
}

type LocationTabSelection = LocationTabName | 'All';

const locationTabNames: LocationTabName[] = ['Outings', 'Spots', 'Routes', 'Points'];

export const LocationTabs = memo(function LocationTabs({ tabs, allContent, initialSearchQuery, initialTab, onSearchChanged, onSearchCleared }: Readonly<LocationTabsProps>) {
    const [activeTab, setActiveTab] = useState<LocationTabSelection>(
        initialTab && locationTabNames.includes(initialTab) ? initialTab : 'All'
    );
    const [searchQuery, setSearchQuery] = useState(initialSearchQuery ?? '');
    const [debouncedSearchQuery] = useDebounceValue(searchQuery, 300);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const previousSearchQueryRef = useRef(searchQuery);
    const [isTypeMenuOpen, setIsTypeMenuOpen] = useState(false);
    const typeMenuRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!isTypeMenuOpen) {
            return;
        }

        const handlePointerDown = (event: PointerEvent) => {
            if (!typeMenuRef.current?.contains(event.target as Node)) {
                setIsTypeMenuOpen(false);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setIsTypeMenuOpen(false);
                typeMenuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
            }
        };

        document.addEventListener('pointerdown', handlePointerDown, true);
        document.addEventListener('keydown', handleKeyDown);
        typeMenuRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();

        return () => {
            document.removeEventListener('pointerdown', handlePointerDown, true);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isTypeMenuOpen]);

    useEffect(() => {
        if (contentRef.current) {
            contentRef.current.scrollTop = 0;
        }
    }, [activeTab, debouncedSearchQuery]);

    useEffect(() => {
        if (previousSearchQueryRef.current.trim() && !searchQuery.trim()) {
            onSearchCleared();
        }

        previousSearchQueryRef.current = searchQuery;
    }, [onSearchCleared, searchQuery]);

    useEffect(() => {
        onSearchChanged(searchQuery);
    }, [onSearchChanged, searchQuery]);

    const handleOptionListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            return;
        }

        event.preventDefault();
        const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'));
        if (options.length === 0) {
            return;
        }

        const currentIndex = options.indexOf(document.activeElement as HTMLButtonElement);
        const nextIndex = event.key === 'Home'
            ? 0
            : event.key === 'End'
                ? options.length - 1
                : event.key === 'ArrowDown'
                    ? (currentIndex + 1) % options.length
                    : (currentIndex - 1 + options.length) % options.length;
        options[nextIndex]?.focus();
    };

    return (
        <>
            <div className={drawerStyles.locationFilters}>
                <DrawerSearchField
                    ariaLabel='Search locations'
                    onChange={setSearchQuery}
                    placeholder='Search locations'
                    value={searchQuery}
                    variant='filters'
                />
                <div className={drawerStyles.tabs}>
                    {tabs.map((tab) => (
                        <button
                            key={tab.label}
                            type='button'
                            className={`${drawerStyles.tab} ${activeTab === tab.label ? drawerStyles.tabActive : ''}`}
                            aria-pressed={activeTab === tab.label}
                            onClick={() => setActiveTab((current) => current === tab.label ? 'All' : tab.label)}
                        >
                            <PrimaryCategoryIcon tabLabel={tab.label} className={drawerStyles.tabIcon} />
                            <span>{tab.label}</span>
                        </button>
                    ))}
                </div>
                <div className={drawerStyles.tabSelectRow}>
                    <div className={drawerStyles.tabSelectMenu} ref={typeMenuRef}>
                        <button
                            type='button'
                            className={drawerStyles.tabSelect}
                            aria-label='Choose location type'
                            aria-haspopup='listbox'
                            aria-expanded={isTypeMenuOpen}
                            onClick={() => setIsTypeMenuOpen((current) => !current)}
                        >
                            <PrimaryCategoryIcon tabLabel={activeTab} className={drawerStyles.tabSelectIcon} />
                            <span>{activeTab}</span>
                            <ChevronDown className={drawerStyles.tabSelectChevron} aria-hidden='true' />
                        </button>
                        {isTypeMenuOpen && (
                            <div
                                className={drawerStyles.tabSelectOptions}
                                role='listbox'
                                aria-label='Location type'
                                onKeyDown={handleOptionListKeyDown}
                            >
                                {(['All', ...tabs.map(({ label }) => label)] as LocationTabSelection[]).map((label) => (
                                    <button
                                        key={label}
                                        type='button'
                                        role='option'
                                        aria-selected={activeTab === label}
                                        className={`${drawerStyles.tabSelectOption} ${activeTab === label ? drawerStyles.tabSelectOptionActive : ''}`}
                                        onClick={() => {
                                            setActiveTab(label);
                                            setIsTypeMenuOpen(false);
                                        }}
                                    >
                                        <PrimaryCategoryIcon tabLabel={label} className={drawerStyles.tabSelectOptionIcon} />
                                        <span>{label}</span>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </div>
            <div className={drawerStyles.content} ref={contentRef}>
                {activeTab === 'All'
                    ? allContent(debouncedSearchQuery)
                    : tabs.map((tab) => activeTab === tab.label && (
                        <div key={tab.label}>{tab.content(debouncedSearchQuery)}</div>
                    ))}
            </div>
        </>
    );
});

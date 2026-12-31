import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { existsSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { visualizer } from 'rollup-plugin-visualizer';
import { defineConfig, type PluginOption } from 'vite';
import { compression } from 'vite-plugin-compression2';
import { VitePWA } from 'vite-plugin-pwa';
import svgr from 'vite-plugin-svgr';
import packageJson from './package.json' with { type: 'json' };

const { version } = packageJson;
const ONE_DAY_IN_SECONDS = 60 * 60 * 24;
const THIRTY_DAYS_IN_SECONDS = ONE_DAY_IN_SECONDS * 30;
const ONE_HUNDRED_EIGHTY_DAYS_IN_SECONDS = ONE_DAY_IN_SECONDS * 180;

// `npm run dev:https` serves the dev server over HTTPS using locally-trusted certificates from .dev/certs.
// Falls back to HTTP if they are missing.
function devHttpsOptions(mode: string): { key: string; cert: string } | undefined {
    if (mode !== 'https') return undefined;
    const key = resolve(process.cwd(), '.dev/certs/localhost-key.pem');
    const cert = resolve(process.cwd(), '.dev/certs/localhost.pem');
    if (!existsSync(key) || !existsSync(cert)) {
        console.warn('[dev] HTTPS mode enabled but .dev/certs/localhost-key.pem / localhost.pem not found; starting with HTTP. See .dev/README.md.');
        return undefined;
    }
    return { key, cert };
}

// GitHub Pages serves 404.html for unknown paths; copying the app shell there lets client-side deep links load.
function githubPagesSpaFallback(): PluginOption {
    let outputDirectory = '';

    return {
        name: 'github-pages-spa-fallback',
        apply: 'build',
        configResolved(config) {
            outputDirectory = resolve(config.root, config.build.outDir);
        },
        async closeBundle() {
            await copyFile(resolve(outputDirectory, 'index.html'), resolve(outputDirectory, '404.html'));
        }
    };
}

export default defineConfig(({ mode }) => {
    const https = devHttpsOptions(mode);

    return {
        define: {
            VITE_APP_VERSION: JSON.stringify(version)
        },
        css: {
            modules: {
                localsConvention: 'camelCaseOnly'
            }
        },
        server: https ? { https } : {},
    plugins: [
        githubPagesSpaFallback(),
        react(),
        babel({ presets: [reactCompilerPreset()] }),
        svgr(),
        // Bundle report only on demand (ANALYZE=true npm run build); default builds stay clean.
        ...(process.env.ANALYZE === 'true'
            ? [visualizer({ filename: 'stats.html', open: false })]
            : []),
        VitePWA({
            devOptions: {
                enabled: true
            },
            registerType: 'prompt',
            strategies: 'generateSW',
            workbox: {
                cleanupOutdatedCaches: true,
                // Claim open clients as soon as the service worker activates, so the page that registered it is controlled immediately.
                // Without this the first online visit leaves the page uncontrolled and the app shell cannot be served offline until a later navigation.
                clientsClaim: true,
                // Serve the precached app shell for any navigation (deep links included) when the network is unavailable.
                navigateFallback: 'index.html',
                globPatterns: ['**/*.{js,css,html,ico,jpg,jpeg,png,svg,txt,webp,woff,woff2}'],
                runtimeCaching: [
                    {
                        // Tide station harmonic constituents (used for tide predictions)
                        urlPattern: ({ url }) => url.origin === 'https://api.openwaters.io' && url.pathname === '/tides/stations',
                        handler: 'CacheFirst',
                        options: {
                            cacheName: 'tide-station-harmonics',
                            expiration: {
                                maxEntries: 300,
                                maxAgeSeconds: ONE_HUNDRED_EIGHTY_DAYS_IN_SECONDS // ~6 months
                            },
                            cacheableResponse: {
                                statuses: [0, 200]
                            }
                        }
                    },
                    {
                        // Google Maps tile layers (Street / Hybrid / Satellite base layers)
                        urlPattern: ({ url }) => url.hostname.endsWith('.google.com') && url.pathname.startsWith('/vt'),
                        handler: 'CacheFirst',
                        options: {
                            cacheName: 'map-tiles',
                            expiration: {
                                maxEntries: 6000,
                                maxAgeSeconds: ONE_HUNDRED_EIGHTY_DAYS_IN_SECONDS // ~6 months
                            },
                            cacheableResponse: {
                                statuses: [0, 200]
                            }
                        }
                    },
                    {
                        // iNaturalist species count observations for the visible map area
                        urlPattern: /^https:\/\/api\.inaturalist\.org\/v1\/observations\/species_counts/,
                        handler: 'NetworkFirst',
                        options: {
                            cacheName: 'inat-species-counts',
                            networkTimeoutSeconds: 4,
                            expiration: {
                                maxEntries: 300,
                                maxAgeSeconds: ONE_HUNDRED_EIGHTY_DAYS_IN_SECONDS, // ~6 months
                                purgeOnQuotaError: true
                            },
                            cacheableResponse: {
                                statuses: [0, 200]
                            }
                        }
                    },
                    {
                        // Taxon (photos) are fetched only when a species image is opened and can be reused offline.
                        urlPattern: ({ url }) => url.origin === 'https://api.inaturalist.org' && /^\/v1\/taxa\/\d+$/.test(url.pathname),
                        handler: 'CacheFirst',
                        options: {
                            cacheName: 'inat-taxon',
                            expiration: {
                                maxEntries: 1000,
                                maxAgeSeconds: ONE_HUNDRED_EIGHTY_DAYS_IN_SECONDS, // ~6 months
                                purgeOnQuotaError: true
                            },
                            cacheableResponse: {
                                statuses: [0, 200]
                            }
                        }
                    },
                    {
                        // iNaturalist taxon photos (thumbnails shown in the species list), served either
                        // from static.inaturalist.org or directly from the S3 bucket (region-specific subdomains included)
                        // e.g. https://inaturalist-open-data.s3.amazonaws.com/photos/9818143/medium.jpeg
                        urlPattern: /^https:\/\/(static\.inaturalist\.org|inaturalist-open-data\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com)\/photos\//i,
                        handler: 'CacheFirst',
                        options: {
                            cacheName: 'inat-photos',
                            expiration: {
                                maxEntries: 2500,
                                maxAgeSeconds: ONE_HUNDRED_EIGHTY_DAYS_IN_SECONDS, // ~6 months
                                purgeOnQuotaError: true
                            },
                            cacheableResponse: {
                                statuses: [0, 200]
                            }
                        }
                    },
                    {
                        // Cache per-species media searches so scrolling back does not repeat GBIF queries.
                        urlPattern: ({ url }) => url.origin === 'https://api.gbif.org'
                            && url.pathname === '/v1/occurrence/search'
                            && url.searchParams.get('mediaType') === 'StillImage'
                            && url.searchParams.get('occurrenceStatus') === 'PRESENT',
                        handler: 'CacheFirst',
                        options: {
                            cacheName: 'gbif-occurrence-images',
                            expiration: {
                                maxEntries: 3000,
                                maxAgeSeconds: ONE_HUNDRED_EIGHTY_DAYS_IN_SECONDS, // ~6 months
                                purgeOnQuotaError: true
                            },
                            cacheableResponse: {
                                statuses: [0, 200]
                            }
                        }
                    },
                    {
                        // Refresh occurrence facets for the rounded visible area, falling back to cache when offline.
                        handler: 'NetworkFirst',
                        options: {
                            cacheName: 'gbif-occurrence-search',
                            networkTimeoutSeconds: 4,
                            expiration: {
                                maxEntries: 1500,
                                maxAgeSeconds: ONE_HUNDRED_EIGHTY_DAYS_IN_SECONDS,
                                purgeOnQuotaError: true
                            },
                            cacheableResponse: {
                                statuses: [0, 200]
                            }
                        },
                        urlPattern: ({ url }) => url.origin === 'https://api.gbif.org' && url.pathname === '/v1/occurrence/search'
                    },
                    {
                        // Species names and taxonomy change slowly, so reuse cached details for up to three months.
                        handler: 'CacheFirst',
                        options: {
                            cacheName: 'gbif-species-details',
                            expiration: {
                                maxEntries: 1000,
                                maxAgeSeconds: ONE_HUNDRED_EIGHTY_DAYS_IN_SECONDS,
                                purgeOnQuotaError: true
                            },
                            cacheableResponse: {
                                statuses: [0, 200]
                            }
                        },
                        urlPattern: ({ url }) => url.origin === 'https://api.gbif.org' && /^\/v1\/species\/\d+$/.test(url.pathname)
                    },
                    {
                        // Cache remote photo hosts used by GBIF occurrence media, including hosts not controlled by GBIF.
                        urlPattern: ({ request }) => request.destination === 'image',
                        handler: 'CacheFirst',
                        options: {
                            cacheName: 'external-images',
                            expiration: {
                                maxEntries: 2500,
                                maxAgeSeconds: ONE_HUNDRED_EIGHTY_DAYS_IN_SECONDS,
                                purgeOnQuotaError: true
                            },
                            cacheableResponse: {
                                statuses: [0, 200]
                            }
                        }
                    },
                    {
                        // Last-resort offline cache for GET API requests to the known data origins
                        // not covered above; other origins are never cached by this fallback.
                        urlPattern: ({ url, request }) => request.method === 'GET' && request.destination === ''
                            && ['https://api.inaturalist.org', 'https://api.gbif.org', 'https://api.openwaters.io']
                                .includes(url.origin),
                        handler: 'NetworkFirst',
                        options: {
                            cacheName: 'external-api-data',
                            networkTimeoutSeconds: 5,
                            expiration: {
                                maxEntries: 500,
                                maxAgeSeconds: THIRTY_DAYS_IN_SECONDS,
                                purgeOnQuotaError: true
                            },
                            cacheableResponse: {
                                statuses: [0, 200]
                            }
                        }
                    }
                ]
            },
            manifest: {
                name: 'Diaz Cross Bird Club Map',
                short_name: 'DCBC Map',
                description: 'Diaz Cross Bird Club map of birding spots.',
                theme_color: 'rgb(0, 0, 0)',
                icons: [
                    {
                        src: 'pwa-64x64.png',
                        sizes: '64x64',
                        type: 'image/png'
                    },
                    {
                        src: 'pwa-192x192.png',
                        sizes: '192x192',
                        type: 'image/png'
                    },
                    {
                        src: 'pwa-512x512.png',
                        sizes: '512x512',
                        type: 'image/png'
                    },
                    {
                        src: 'maskable-icon-512x512.png',
                        sizes: '512x512',
                        type: 'image/png',
                        purpose: 'maskable'
                    }
                ],
                background_color: 'rgb(0, 0, 0)',
                display: 'standalone',
                launch_handler: {
                    client_mode: [
                        'focus-existing',
                        'auto'
                    ]
                }
            }
        }),
        // Precompressed .br/.gz sidecars for hosts that negotiate static encoding.
        // GitHub Pages gzips on the fly via its CDN today, so these mainly hedge
        // against hosting changes and help any statically-served mirror.
        compression({
            algorithms: ['brotliCompress', 'gzip'],
            include: /\.(?:js|mjs|css|html|json|txt|webmanifest)$/i,
            threshold: 1024,
            skipIfLargerOrEqual: true
        })
    ],
    build: {
        chunkSizeWarningLimit: 600,
        rolldownOptions: {
            checks: { bundlerTimings: false },
            output: {
                codeSplitting: {
                    groups: [
                        {
                            name: 'react',
                            test: /node_modules[\\/](react|react-dom)/
                        },
                        {
                            name: 'leaflet',
                            test: /node_modules[\\/](leaflet|leaflet.locatecontrol|react-leaflet|pbf|@mapbox[\\/]vector-tile)/
                        },
                        {
                            name: 'ui',
                            test: /node_modules[\\/](lucide-react|usehooks-ts|geojson|@tanstack[\\/](react-virtual|virtual-core))/
                        },
                        {
                            name: 'geojson',
                            test: /src[\\/]assets[\\/]geojson[\\/].*\.json$/
                        },
                        {
                            name: 'tides',
                            test: /node_modules[\\/]@neaps[\\/]tide-predictor/
                        },
                        {
                            name: 'astra',
                            test: /node_modules[\\/]suncalc/
                        },
                        {
                            name: 'edit',
                            test: /src[\\/]edit[\\/]/,
                            includeDependenciesRecursively: false
                        },
                        {
                            name: 'audio',
                            test: /src[\\/]audio[\\/]/,
                            includeDependenciesRecursively: false
                        }
                    ]
                }
            }
        }
    }
    };
});

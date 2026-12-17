/**
 * This file was automatically generated based on your preset configuration.
 *
 * For better type checking and IntelliSense:
 * 1. Install azion config as dev dependency:
 *    npm install -D @aziontech/config
 *
 * 2. Use defineConfig:
 *    import { defineConfig } from '@aziontech/config'
 *
 * 3. Replace the configuration with defineConfig:
 *    export default defineConfig({
 *      // Your configuration here
 *    })
 *
 * For more configuration options, visit:
 * https://github.com/aziontech/lib/tree/main/packages/config
 */

module.exports = {
  version: 6,
  build: {
    preset: 'html',
    polyfills: true
  },
  storage: [
    {
      name: 'marvin-project-20261216095811',
      prefix: '20261216100033',
      dir: './www',
      workloadsAccess: 'read_only'
    }
  ],
  connectors: [
    {
      name: 'marvin-project',
      type: 'storage',
      attributes: {
        bucket: 'marvin-project-20261216095811',
        prefix: '20261216100033'
      }
    }
  ],
  applications: [
    {
      name: 'marvin-project',
      cache: [
        {
          name: 'marvin-project',
          browser: {
            maxAgeSeconds: 7200
          },
          edge: {
            maxAgeSeconds: 7200
          }
        }
      ],
      rules: {
        request: [
          {
            name: 'Deliver Static Assets and Set Cache Policy',
            description:
              'Deliver static assets directly from storage and set cache policy',
            criteria: [
              [
                {
                  variable: '${uri}',
                  conditional: 'if',
                  operator: 'matches',
                  argument:
                    '\.(jpg|jpeg|png|gif|bmp|webp|svg|ico|ttf|otf|woff|woff2|eot|pdf|doc|docx|xls|xlsx|ppt|pptx|mp4|webm|mp3|wav|ogg|css|js|json|xml|html|txt|csv|zip|rar|7z|tar|gz|webmanifest|map|md|yaml|yml)$'
                }
              ]
            ],
            behaviors: [
              {
                type: 'set_connector',
                attributes: {
                  value: 'marvin-project'
                }
              },
              {
                type: 'set_cache_policy',
                attributes: {
                  value: 'marvin-project'
                }
              },
              {
                type: 'deliver'
              }
            ]
          },
          {
            name: 'Redirect to index.html',
            description: 'Handle directory requests by rewriting to index.html',
            criteria: [
              [
                {
                  variable: '${uri}',
                  conditional: 'if',
                  operator: 'matches',
                  argument: '.*/$'
                }
              ]
            ],
            behaviors: [
              {
                type: 'set_connector',
                attributes: {
                  value: 'marvin-project'
                }
              },
              {
                type: 'rewrite_request',
                attributes: {
                  value: '${uri}index.html'
                }
              }
            ]
          },
          {
            name: 'Redirect to index.html for Subpaths',
            description: 'Handle subpath requests by rewriting to index.html',
            criteria: [
              [
                {
                  variable: '${uri}',
                  conditional: 'if',
                  operator: 'matches',
                  argument: '^/demo$'
                }
              ]
            ],
            behaviors: [
              {
                type: 'set_connector',
                attributes: {
                  value: 'marvin-project'
                }
              },
              {
                type: 'rewrite_request',
                attributes: {
                  value: '${uri}/index.html'
                }
              }
            ]
          }
        ],
        response: []
      }
    }
  ],
  environments: [
    {
      name: 'Production',
      deploymentPolicy: 'single_version'
    }
  ],
  deployments: [
    {
      name: 'marvin-project',
      bindingPolicy: 'FLEXIBLE'
    }
  ],
  workloads: [
    {
      name: 'marvin-project',
      infrastructure: 1,
      bindings: [
        {
          environment: 'Production',
          deployment: 'marvin-project'
        }
      ]
    }
  ]
}

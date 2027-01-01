import { version } from '../package.json'

const React = require('react')
const h = React.createElement
const PROJECT_URL = 'https://github.com/TZYCeng/DSH-The-Model-List'
const externalLink = (href, label) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' },
  label, h('span', { 'aria-hidden': true }, ' ↗'))

export function ProviderFooter({ t }) {
  return h('footer', { className: 'mvp_providerFooter', 'aria-label': 'DSH-The-Model-List' },
    h('span', null, t('support.current') + ': ' + version),
    externalLink(PROJECT_URL, t('support.star')),
    externalLink(PROJECT_URL + '/issues', t('support.issues')))
}

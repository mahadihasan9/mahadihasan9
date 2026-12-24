import { readFile, writeFile } from 'node:fs/promises';

const USER = process.env.GH_USER || 'mahadihasan9';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
const README = new URL('../../README.md', import.meta.url);
const START = '<!-- PINNED:START -->';
const END = '<!-- PINNED:END -->';
const MAX_REPOS = 6;
const USER_AGENT = `${USER}-profile-pinned-sync`;

async function pinnedFromGraphQL() {
    if (!TOKEN) return null;

    const query = `
        query ($login: String!) {
            user(login: $login) {
                pinnedItems(first: 6, types: REPOSITORY) {
                    nodes {
                        ... on Repository {
                            name
                        }
                    }
                }
            }
        }
    `;

    const res = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${TOKEN}`,
            'Content-Type': 'application/json',
            'User-Agent': USER_AGENT
        },
        body: JSON.stringify({ query, variables: { login: USER } })
    });

    if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}`);

    const payload = await res.json();
    if (Array.isArray(payload.errors) && payload.errors.length) {
        throw new Error(payload.errors.map((error) => error.message).join('; '));
    }

    const nodes = payload?.data?.user?.pinnedItems?.nodes || [];
    return nodes.map((node) => node?.name).filter(Boolean).slice(0, MAX_REPOS);
}

async function pinnedFromProfileHtml() {
    const res = await fetch(`https://github.com/${USER}`, {
        headers: { 'User-Agent': USER_AGENT }
    });
    if (!res.ok) throw new Error(`Profile HTTP ${res.status}`);

    const html = await res.text();
    const containerStart = html.indexOf('js-pinned-items-reorder-container');
    if (containerStart === -1) return [];

    const listStart = html.indexOf('<ol', containerStart);
    const listEnd = html.indexOf('</ol>', listStart);
    if (listStart === -1 || listEnd === -1) return [];

    const segment = html.slice(listStart, listEnd);
    const repoPattern = new RegExp(`href="/${USER}/([^"/?#]+)"`, 'g');
    const names = [];
    let match;

    while ((match = repoPattern.exec(segment)) !== null && names.length < MAX_REPOS) {
        const name = match[1];
        if (name === USER || names.includes(name)) continue;
        names.push(name);
    }

    return names;
}

function renderPinnedTable(repos) {
    const rows = [];

    for (let i = 0; i < repos.length; i += 2) {
        const cells = repos.slice(i, i + 2).map((repo) => {
            const link = `https://github.com/${USER}/${repo}`;
            const image = `https://github-readme-stats.vercel.app/api/pin/?username=${USER}&repo=${encodeURIComponent(repo)}&theme=tokyonight&hide_border=true`;

            return [
                '    <td width="50%">',
                `      <a href="${link}">`,
                `        <img src="${image}" alt="${repo}" />`,
                '      </a>',
                '    </td>'
            ].join('\n');
        });

        rows.push(`  <tr>\n${cells.join('\n')}\n  </tr>`);
    }

    return `<table>\n${rows.join('\n')}\n</table>`;
}

async function main() {
    let repos = null;

    try {
        repos = await pinnedFromGraphQL();
    } catch (error) {
        console.warn(`GraphQL pinned lookup failed (${error.message}); falling back to profile HTML.`);
    }

    if (!repos || !repos.length) {
        repos = await pinnedFromProfileHtml();
    }

    if (!repos || !repos.length) {
        console.log('No pinned repositories found; leaving README unchanged.');
        return;
    }

    const readme = await readFile(README, 'utf8');
    const startIndex = readme.indexOf(START);
    const endIndex = readme.indexOf(END);

    if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
        throw new Error('Pinned markers not found in README.md');
    }

    const currentBlock = readme.slice(startIndex, endIndex + END.length);
    const nextBlock = `${START}\n${renderPinnedTable(repos)}\n${END}`;

    if (currentBlock === nextBlock) {
        console.log('Featured projects already match pinned repositories:', repos.join(', '));
        return;
    }

    const updated = `${readme.slice(0, startIndex)}${nextBlock}${readme.slice(endIndex + END.length)}`;
    await writeFile(README, updated, 'utf8');
    console.log('Updated featured projects from pinned repositories:', repos.join(', '));
}

main().catch((error) => {
    console.error('Failed to sync pinned repositories:', error);
    process.exitCode = 1;
});

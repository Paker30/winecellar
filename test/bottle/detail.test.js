import React from 'react';
import { act, create } from 'react-test-renderer';
import PouchDB from 'pouchdb-browser';
import { DeleteOutlined, EditOutlined } from '@ant-design/icons';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import translation from '../../public/locales/en/translation.json';
import App from '../../src/App';

jest.mock('pouchdb-browser', () => jest.fn());
jest.mock('../../src/components/search', () => 'search-box');
jest.mock('../../src/components/login', () => 'login-form');
jest.mock('../../src/components/new', () => (props) => jest.requireActual('react').createElement('bottle-form', props));
// In the Node test renderer, replace Ant Design's browser-dependent controls.
jest.mock('antd', () => {
    const { createElement } = jest.requireActual('react');
    const List = ({ dataSource, renderItem }) => dataSource.map((row) => createElement('li', { key: row.bottle.id }, renderItem(row)));
    List.Item = ({ children, extra }) => createElement('div', null, children, extra);
    List.Item.Meta = ({ title }) => title;
    return { Button: 'button', Rate: 'span', ConfigProvider: 'div', Layout: { Footer: 'footer' }, List };
});

let mockLocation;
jest.mock('react-router-dom', () => {
    const router = jest.requireActual('react-router-dom');
    const { createElement } = jest.requireActual('react');
    return {
        ...router,
        BrowserRouter: ({ children }) => createElement(router.MemoryRouter, {
            initialEntries: [mockLocation],
            future: { v7_startTransition: true, v7_relativeSplatPath: true }
        }, children)
    };
});

const wine = { id: 'bottle-1', name: 'Rioja', color: 'Red', type: 'Wine', notes: 'Cherry' };
const rows = [{ id: 'user-1', doc: { name: 'Alex' } }, { id: 'row-1', doc: wine }];

beforeAll(() => i18n.use(initReactI18next).init({ lng: 'en', resources: { en: { translation } } }));

async function open(url, db = {}) {
    mockLocation = url;
    PouchDB.mockImplementation(() => ({ allDocs: async () => ({ rows }), ...db }));
    let app;
    await act(async () => {
        app = create(<App />, { createNodeMock: () => ({ scrollIntoView: jest.fn() }) });
    });
    return app;
}

test.each(['/?bottle=bottle-1', '/index.html?bottle=bottle-1', '/bottle?id=bottle-1'])('waits for the cellar when opening %s', async (url) => {
    let load;
    const pending = new Promise((resolve) => { load = resolve; });
    const app = await open(url, { allDocs: () => pending });
    expect(app.toJSON().children).toEqual([translation.loading]);

    await act(async () => { load({ rows }); });
    expect(app.root.findByProps({ href: '/?bottle=bottle-1' }).children).toEqual([wine.name]);
    expect(app.root.findAllByType('div').some((node) => node.children.includes(wine.notes))).toBe(true);
});

test.each(['/?bottle=gone', '/?bottle=', '/bottle'])('keeps the cellar usable for a missing bottle at %s', async (url) => {
    const app = await open(url);
    expect(app.root.findByProps({ role: 'status' }).findByType('a').props.href).toBe('/');
    expect(app.root.findByProps({ href: '/?bottle=bottle-1' }).children).toEqual([wine.name]);
});

test.each(['open', 'read'])('offers a retry when the database fails to %s', async (failure) => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        const unavailable = () => { throw new Error('Unavailable'); };
        if (failure === 'open') PouchDB.mockImplementationOnce(unavailable);
        const app = await open('/?bottle=bottle-1', { allDocs: async () => unavailable() });
        expect(app.root.findByProps({ role: 'alert' }).findByType('button')).toBeDefined();
        expect(app.toJSON().children[0].children).toEqual([translation.loadError]);
    } finally {
        error.mockRestore();
    }
});

test('lists encoded bottle links on the home page without opening a detail', async () => {
    const bottles = ['Wine', 'Champagne', 'Vermout'].flatMap((type) => ['Pink', 'White'].map((color) => ({
        id: type + color,
        doc: { type, color, name: type, id: `${type} & ${color}` }
    })));
    const app = await open('/index.html', { allDocs: async () => ({ rows: [...rows, ...bottles] }) });
    expect(app.root.findAllByProps({ role: 'status' })).toHaveLength(0);
    bottles.forEach(({ doc }) => {
        expect(app.root.findByProps({ href: `/?bottle=${encodeURIComponent(doc.id)}` }).children).toEqual([doc.name]);
    });
});

test('the first bottle added to the cellar links to its stored id', async () => {
    const put = jest.fn().mockResolvedValue({ rev: '1' });
    const app = await open('/add', { allDocs: async () => ({ rows: [rows[0]] }), put });
    await act(async () => { app.root.findByType('bottle-form').props.add({ name: wine.name }); });
    const saved = put.mock.calls[0][0];
    expect(app.root.findByProps({ href: `/?bottle=${saved.id}` }).children).toEqual([wine.name]);
});

test('the edit action keeps the same detail link after a name change', async () => {
    const app = await open('/?bottle=bottle-1', { put: async () => ({ rev: '2' }) });
    const edit = app.root.find((node) => node.type === 'button' && node.props.icon.type === EditOutlined);
    await act(async () => { edit.props.onClick(); });
    await act(async () => { app.root.findByType('bottle-form').props.add({ ...wine, name: 'Reserva' }); });
    expect(app.root.findByProps({ href: '/?bottle=bottle-1' }).children).toEqual(['Reserva']);
});

test('deleting the open bottle clears the detail and removes its link', async () => {
    const remove = jest.fn().mockResolvedValue({});
    const app = await open('/?bottle=bottle-1', { remove });
    const del = app.root.find((node) => node.type === 'button' && node.props.icon.type === DeleteOutlined);
    await act(async () => { del.props.onClick(); });
    expect(remove).toHaveBeenCalledWith(wine);
    expect(app.root.findAllByProps({ href: '/?bottle=bottle-1' })).toHaveLength(0);
    expect(app.root.findAllByProps({ role: 'status' })).toHaveLength(0);
});

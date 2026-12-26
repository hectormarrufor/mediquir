'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ActionIcon, Badge, Button, Checkbox, Collapse, Group, Menu, Paper, SegmentedControl, Select, SimpleGrid, Stack, Switch, TextInput, Tooltip } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
    IconAdjustmentsHorizontal, IconArrowBackUp, IconBarcode, IconCategory, IconChevronsDown,
    IconChevronsUp, IconColumns3, IconDots, IconFileSpreadsheet, IconFileTypePdf, IconFilterOff,
    IconLock, IconLockOpen, IconPhotoCheck, IconPlus, IconSearch, IconX,
} from '@tabler/icons-react';
import { COLUMNAS, VISTAS_COLUMNAS, detectarVista } from '../_lib/columnas';

const ESTADOS = [
    { value: '', label: 'Todos' },
    { value: 'pendiente', label: 'Sin auditar' },
    { value: 'auditado', label: 'Auditados' },
    { value: 'falla', label: 'En falla' },
    { value: 'bajo', label: 'Bajo mín.' },
];

const OPCIONES_VISTA = [
    ...Object.entries(VISTAS_COLUMNAS).map(([value, v]) => ({ value, label: `Vista: ${v.label}` })),
    { value: 'personalizada', label: 'Vista: Personalizada', disabled: true },
];

const aOpciones = (lista) => (lista || []).map((o) => ({ value: String(o.id), label: o.nombre }));

export default function BarraFiltros({
    params, setParams, hayFiltros, limpiarFiltros, opciones, isMobile,
    columnasVisibles, setColumnasVisibles, onRestablecerColumnas, puedeEditar, bloqueado, setBloqueado,
    onDeshacer, hayHistorial, onNuevo, onListaPrecios, onExportar, onNavegar,
    grupos = [], contraidos = new Set(), setContraidos = () => {},
}) {
    const [texto, setTexto] = useState(params.q);
    const [verFiltros, setVerFiltros] = useState(false);
    const nFiltrosSecundarios = ['categoriaId', 'marcaId', 'grupoId', 'tagId', 'oferta'].filter((k) => Boolean(params[k])).length;
    const [textoDebounced] = useDebouncedValue(texto, 300);
    const enviado = useRef(params.q);
    const vistaActual = detectarVista(columnasVisibles);

    useEffect(() => {
        if (params.q !== enviado.current) { enviado.current = params.q; setTexto(params.q); }
    }, [params.q]);
    useEffect(() => {
        const q = textoDebounced.trim();
        if (q !== enviado.current) { enviado.current = q; setParams({ q }); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [textoDebounced]);

    const selector = (placeholder, datos, clave, extra = {}) => (
        <Select
            key={clave} size="xs" placeholder={placeholder} data={datos} value={params[clave] || null}
            onChange={(v) => setParams({ [clave]: v })} clearable {...extra}
        />
    );

    const filtros = [
        selector('Categoría', aOpciones(opciones?.categorias), 'categoriaId', { searchable: true }),
        selector('Marca', aOpciones(opciones?.marcas), 'marcaId', { searchable: true }),
        selector('Grupo de equivalencia', aOpciones(opciones?.grupos), 'grupoId', { searchable: true }),
        selector('Etiqueta', aOpciones(opciones?.tags), 'tagId', { searchable: true }),
        selector('Ofertas', [{ value: 'con', label: 'Con descuento' }, { value: 'sin', label: 'Sin descuento' }], 'oferta'),
    ];

    const cambiarVista = (v) => {
        if (!v || !VISTAS_COLUMNAS[v]) return;
        setColumnasVisibles(VISTAS_COLUMNAS[v].cols);
    };

    const menuMas = (
        <Menu shadow="md" position="bottom-end" withinPortal>
            <Menu.Target>
                <Button size="xs" variant="default" leftSection={<IconDots size={14} />} tt="none">Más</Button>
            </Menu.Target>
            <Menu.Dropdown>
                <Menu.Label>Exportar</Menu.Label>
                <Menu.Item leftSection={<IconFileTypePdf size={14} />} onClick={onListaPrecios}>Lista de precios (PDF / Excel)</Menu.Item>
                <Menu.Item leftSection={<IconFileSpreadsheet size={14} />} onClick={onExportar}>Exportar tabla a Excel</Menu.Item>
                {!isMobile && grupos.length > 0 && (
                    <>
                        <Menu.Divider />
                        <Menu.Item
                            leftSection={contraidos.size ? <IconChevronsDown size={14} /> : <IconChevronsUp size={14} />}
                            onClick={() => setContraidos(contraidos.size ? new Set() : new Set(grupos))}
                        >
                            {contraidos.size ? 'Expandir todos los grupos' : 'Contraer todos los grupos'}
                        </Menu.Item>
                    </>
                )}
                {puedeEditar && onNavegar && (
                    <>
                        <Menu.Divider />
                        <Menu.Label>Mantenimiento</Menu.Label>
                        <Menu.Item leftSection={<IconBarcode size={14} />} onClick={() => onNavegar('/superuser/inventario/codigos')}>Códigos de barras</Menu.Item>
                        <Menu.Item leftSection={<IconPhotoCheck size={14} />} onClick={() => onNavegar('/superuser/inventario/auditar')}>Revisar fotos y empaques</Menu.Item>
                        <Menu.Item leftSection={<IconCategory size={14} />} onClick={() => onNavegar('/superuser/inventario/clasificacion')}>Marcas, categorías y grupos</Menu.Item>
                    </>
                )}
            </Menu.Dropdown>
        </Menu>
    );

    const controlesDerecha = (
        <Group gap={6} wrap="nowrap">
            {hayFiltros && (
                <Tooltip label="Limpiar filtros">
                    <ActionIcon size="md" variant="subtle" color="red" onClick={limpiarFiltros} aria-label="Limpiar filtros"><IconFilterOff size={16} /></ActionIcon>
                </Tooltip>
            )}
            <Button
                size="xs"
                variant={nFiltrosSecundarios > 0 ? 'filled' : 'default'}
                color="navy.9"
                leftSection={<IconAdjustmentsHorizontal size={14} />}
                rightSection={nFiltrosSecundarios > 0 ? <Badge size="xs" circle color="sky.3" c="navy.9">{nFiltrosSecundarios}</Badge> : null}
                onClick={() => setVerFiltros((v) => !v)}
                tt="none"
            >
                Filtros
            </Button>

            {!isMobile && (
                <Select
                    size="xs"
                    w={175}
                    allowDeselect={false}
                    data={OPCIONES_VISTA}
                    value={vistaActual}
                    onChange={cambiarVista}
                    aria-label="Vista de columnas"
                />
            )}

            {puedeEditar && (
                <>
                    <Tooltip label={hayHistorial ? 'Deshacer última edición (Ctrl+Z)' : 'Nada que deshacer'}>
                        <ActionIcon variant="default" size="md" disabled={!hayHistorial} onClick={onDeshacer} aria-label="Deshacer"><IconArrowBackUp size={16} /></ActionIcon>
                    </Tooltip>
                    {!isMobile && (
                        <Switch
                            size="xs" color="teal" checked={!bloqueado} onChange={(e) => setBloqueado(!e.currentTarget.checked)}
                            onLabel={<IconLockOpen size={11} />} offLabel={<IconLock size={11} />}
                            label="Editar" aria-label="Activar edición en la hoja"
                        />
                    )}
                </>
            )}

            {!isMobile && (
                <Menu shadow="md" closeOnItemClick={false} position="bottom-end">
                    <Menu.Target>
                        <Tooltip label="Personalizar columnas">
                            <ActionIcon size="md" variant="default" aria-label="Columnas"><IconColumns3 size={16} /></ActionIcon>
                        </Tooltip>
                    </Menu.Target>
                    <Menu.Dropdown>
                        <Menu.Label>Columnas visibles</Menu.Label>
                        {COLUMNAS.filter((c) => !c.fija).map((c) => (
                            <Menu.Item key={c.key} onClick={() => setColumnasVisibles(columnasVisibles.includes(c.key) ? columnasVisibles.filter((k) => k !== c.key) : [...columnasVisibles, c.key])}>
                                <Checkbox size="xs" readOnly label={c.label} checked={columnasVisibles.includes(c.key)} styles={{ root: { pointerEvents: 'none' } }} />
                            </Menu.Item>
                        ))}
                        <Menu.Divider />
                        <Menu.Label>Arrastra el título para mover y el borde derecho para redimensionar</Menu.Label>
                        <Menu.Item closeMenuOnClick onClick={onRestablecerColumnas}>Restablecer orden y anchos</Menu.Item>
                    </Menu.Dropdown>
                </Menu>
            )}

            {menuMas}
            <Button size="xs" color="navy.9" leftSection={<IconPlus size={14} />} onClick={onNuevo} tt="none">Nuevo</Button>
        </Group>
    );

    return (
        <Paper withBorder radius="md" p="xs" mb="xs" bg="white">
            <Stack gap="xs">
                <Group gap="xs" wrap="wrap" align="center">
                    <TextInput
                        size="xs"
                        flex="1 1 220px"
                        placeholder="Buscar por nombre, código, marca o etiqueta…"
                        leftSection={<IconSearch size={15} />}
                        rightSection={texto ? <ActionIcon variant="subtle" color="gray" size="xs" onClick={() => setTexto('')} aria-label="Borrar búsqueda"><IconX size={13} /></ActionIcon> : null}
                        value={texto}
                        onChange={(e) => setTexto(e.currentTarget.value)}
                    />
                    <SegmentedControl
                        size="xs" radius="xl" color="navy.9"
                        value={params.stock === 'bajo' ? 'bajo' : (params.auditoria || '')}
                        data={ESTADOS}
                        onChange={(v) => {
                            if (v === 'bajo') setParams({ stock: 'bajo', auditoria: '' });
                            else if (v) setParams({ auditoria: v, stock: '' });
                            else setParams({ auditoria: '', stock: '' });
                        }}
                        fullWidth={isMobile}
                    />
                    {!isMobile && controlesDerecha}
                </Group>

                {isMobile && <Group justify="space-between" gap={6} wrap="wrap">{controlesDerecha}</Group>}

                <Collapse in={verFiltros || nFiltrosSecundarios > 0}>
                    <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }} spacing="xs">{filtros}</SimpleGrid>
                </Collapse>
            </Stack>
        </Paper>
    );
}

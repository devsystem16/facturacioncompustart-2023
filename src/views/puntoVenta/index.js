import React, { useContext, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Grid,
  Card,
  CardContent,
  makeStyles,
  Container,
  Typography,
  Box,
  Button,
  colors
} from '@material-ui/core';
import Swal from 'sweetalert2';
import date from 'date-and-time';
import ShoppingCartIcon from '@material-ui/icons/ShoppingCart';

import Factura from './factura';
import ListadoProductos from './listadoProductos';
import NuevoPeriodo from '../../components/Periodo/NuevoPeriodo/NuevoPeriodo';
import { ProductosContext } from '../../context/ProductosContext';
import { ClienteContext } from '../../context/ClienteContext';
import { PeriodoContext } from '../../context/PeriodoContext';
import { FacturaContext } from '../../context/FacturaContext';

const useStyles = makeStyles((theme) => ({
  root: {
    flexGrow: 1,
    padding: theme.spacing(1),
    backgroundColor: theme.palette.background.dark,
    minHeight: '100%'
  },
  headerCard: {
    background: 'linear-gradient(135deg, #3f51b5 0%, #1a237e 100%)',
    color: '#fff',
    marginBottom: theme.spacing(1)
  },
  productosCard: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column'
  },
  facturaCard: {
    height: '100%',
    borderTop: `3px solid ${colors.indigo[500]}`
  },
  paper: {
    padding: theme.spacing(2),
    textAlign: 'center',
    color: theme.palette.text.secondary
  },
  shortcutHint: {
    fontSize: 10,
    color: 'rgba(255,255,255,0.6)',
    marginLeft: 16
  }
}));

const PuntoVenta = () => {
  const classes = useStyles();
  const location = useLocation();
  const navigate = useNavigate();
  const { ObtenerProductos, setProductos, buscarProductos, productosTemp } =
    useContext(ProductosContext);
  const { setCurrentCliente } = useContext(ClienteContext);
  const { periodoActivo, verificarPeriodoActivo } = useContext(PeriodoContext);
  const { limpiarFactura, facturaModificar, cargarFacturaModificar } =
    useContext(FacturaContext);

  useEffect(() => {
    inicializarPuntoVenta();
  }, []);

  // Atajos de teclado globales
  useEffect(() => {
    const handleKeyDown = (e) => {
      switch (e.key) {
        case 'F2':
          e.preventDefault();
          document.querySelector('[data-shortcut="guardar"]')?.click();
          break;
        case 'F3':
          e.preventDefault();
          const buscador = document.querySelector('[data-shortcut="buscador"] input');
          if (buscador) buscador.focus();
          break;
        case 'F4':
          e.preventDefault();
          const clienteInput = document.querySelector('#debug');
          if (clienteInput) clienteInput.focus();
          break;
        case 'F8':
          e.preventDefault();
          limpiarFactura();
          break;
        default:
          break;
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [limpiarFactura]);

  const inicializarPuntoVenta = async () => {
    setCurrentCliente({ cedula: '', nombres: '-SELECCIONE-' });
    const listaProductos = await ObtenerProductos();

    // Modo modificación: viene desde el histórico de facturas.
    const row = location.state?.modificarFactura;
    if (row) {
      await cargarFacturaModificar(row, listaProductos || []);
      setCurrentCliente({
        id: row.cliente_id,
        cedula: row.cedula,
        nombres: row.cliente,
        telefono: row.telefono
      });
      // Quitar el state para que un refresh no vuelva a cargar la factura.
      navigate('/app/puntoventa', { replace: true, state: null });
      return;
    }

    await mostrarAlertaSiPeriodoAnteriorActivo();
  };

  const cancelarModificacion = () => {
    limpiarFactura();
    navigate('/app/facturas');
  };

  const mostrarAlertaSiPeriodoAnteriorActivo = async () => {
    const periodo = await verificarPeriodoActivo();
    if (periodo?.estado === 'periodo-anterior-activo') {
      const fecha = date.format(
        new Date(periodo.periodo.fecha_apertura),
        'YYYY-MM-DD'
      );
      Swal.fire(`Está facturando con un periodo del: ${fecha}`);
    }
  };

  return (
    <div className={classes.root}>
      <Container maxWidth={false} disableGutters>
        {/* Header */}
        <Card className={classes.headerCard}>
          <CardContent style={{ padding: '12px 20px' }}>
            <Box display="flex" alignItems="center" justifyContent="space-between">
              <Box display="flex" alignItems="center">
                <ShoppingCartIcon style={{ marginRight: 10, fontSize: 28 }} />
                <Typography variant="h5" style={{ color: '#fff', fontWeight: 600 }}>
                  Punto de Venta
                </Typography>
              </Box>
              <Typography className={classes.shortcutHint}>
                F2: Guardar | F3: Buscar | F4: Cliente | F8: Nueva Venta
              </Typography>
            </Box>
          </CardContent>
        </Card>

        {facturaModificar && (
          <Box
            mb={1}
            p={1.5}
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            style={{
              backgroundColor: colors.amber[100],
              border: `1px solid ${colors.amber[600]}`,
              borderRadius: 4
            }}
          >
            <Typography variant="body2" style={{ fontWeight: 600 }}>
              Modificando factura #{facturaModificar.id} del{' '}
              {String(facturaModificar.fecha).substring(0, 10)}: al guardar se
              anulará y se generará una nueva con esa misma fecha.
              {facturaModificar.es_credito && facturaModificar.abonos > 0 && (
                <> Los abonos ya registrados (${facturaModificar.abonos.toFixed(2)}) se mantienen si la nueva sigue siendo crédito.</>
              )}
            </Typography>
            <Button size="small" variant="outlined" onClick={cancelarModificacion}>
              Cancelar modificación
            </Button>
          </Box>
        )}

        {periodoActivo ? (
          <Grid container spacing={1}>
            {/* Productos */}
            <Grid item xs={12} md={5}>
              <Card className={classes.productosCard}>
                <ListadoProductos
                  setProductos={setProductos}
                  buscarProductos={buscarProductos}
                  productos={productosTemp}
                  classes={classes}
                />
              </Card>
            </Grid>

            {/* Factura */}
            <Grid item xs={12} md={7}>
              <Card className={classes.facturaCard}>
                <CardContent>
                  <Factura esProforma={false} />
                </CardContent>
              </Card>
            </Grid>
          </Grid>
        ) : (
          <Card>
            <CardContent>
              <NuevoPeriodo />
            </CardContent>
          </Card>
        )}
      </Container>
    </div>
  );
};

export default PuntoVenta;

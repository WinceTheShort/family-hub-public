import { useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import {
  AppBar,
  Box,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Toolbar,
  Typography,
} from '@mui/material';
import FolderIcon from '@mui/icons-material/Folder';
import MenuIcon from '@mui/icons-material/Menu';
import MusicNoteIcon from '@mui/icons-material/MusicNote';
import LogoutButton from '../features/identity/LogoutButton';

const drawerWidth = 220;

const sections = [
  { path: '/files', label: 'Files', icon: <FolderIcon /> },
  { path: '/music', label: 'Music', icon: <MusicNoteIcon /> },
];

/** The header and navigation around every page. */
export default function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname, state } = useLocation();

  const navigation = (
    <>
      <Toolbar />
      <List component="nav">
        {sections.map(({ path, label, icon }) => {
          const selected = pathname === path || pathname.startsWith(`${path}/`);
          return (
            <ListItemButton
              key={path}
              component={Link}
              to={path}
              // A link to the same address replaces the history entry. That's
              // kept for a page's plain start. An entry with state shows more
              // than that, such as an open folder, so Back must return to it.
              replace={pathname === path && state === null}
              selected={selected}
              aria-current={selected ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}
            >
              <ListItemIcon>{icon}</ListItemIcon>
              <ListItemText primary={label} />
            </ListItemButton>
          );
        })}
      </List>
    </>
  );

  const paper = { '& .MuiDrawer-paper': { width: drawerWidth } };

  return (
    <Box sx={{ display: 'flex' }}>
      <AppBar position="fixed" sx={{ zIndex: { sm: 1300 } }}>
        <Toolbar>
          <IconButton
            color="inherit"
            edge="start"
            aria-label="Open navigation"
            onClick={() => setMenuOpen(true)}
            sx={{ mr: 1, display: { sm: 'none' } }}
          >
            <MenuIcon />
          </IconButton>
          <Typography
            variant="h6"
            component="div"
            noWrap
            sx={{ flexShrink: 0 }}
          >
            Family Hub
          </Typography>
          {/* Pushes what follows to the right edge. */}
          <Box sx={{ flexGrow: 1, minWidth: 8 }} />
          <LogoutButton />
        </Toolbar>
      </AppBar>

      {/* Phones get a drawer that slides in; wider screens keep it open. */}
      <Drawer
        variant="temporary"
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        sx={{ display: { xs: 'block', sm: 'none' }, ...paper }}
      >
        {navigation}
      </Drawer>
      <Drawer
        variant="permanent"
        sx={{
          display: { xs: 'none', sm: 'block' },
          width: drawerWidth,
          flexShrink: 0,
          ...paper,
        }}
      >
        {navigation}
      </Drawer>

      <Box component="main" sx={{ flexGrow: 1, minWidth: 0, p: 3 }}>
        <Toolbar />
        <Outlet />
      </Box>
    </Box>
  );
}
